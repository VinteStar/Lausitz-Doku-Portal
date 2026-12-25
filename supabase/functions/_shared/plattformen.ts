// Anbindung an Instagram, TikTok und YouTube.
// Jede Plattform hat dieselben Funktionen, damit der Rest des Codes nicht wissen muss,
// wohin gerade hochgeladen wird.
//
// WICHTIG: Die Schnittstellen der Plattformen ändern sich öfter. Wenn etwas nicht klappt,
// zuerst die aktuelle Entwicklerdoku prüfen (Links im README).

import { callbackUrl, env, fetchJson, sleep } from "./basis.ts";

export type Plattform = "instagram" | "tiktok" | "youtube";

export interface Tokens {
  access_token: string;
  refresh_token?: string | null;
  laeuft_ab?: string | null; // ISO-Zeit
}

export interface Konto {
  externe_konto_id: string;
  konto_name: string;
}

export interface Zahlen {
  aufrufe: number | null;
  likes: number | null;
  kommentare: number | null;
  shares: number | null;
}

export interface Upload {
  accessToken: string;
  kontoId: string;
  videoUrl: string; // zeitlich begrenzter Link auf die Datei (für Instagram)
  ladeBytes: () => Promise<ArrayBuffer>; // Datei selbst (für TikTok und YouTube)
  titel: string;
  caption: string;
}

export interface Adapter {
  authUrl(state: string): string;
  codeEinloesen(code: string): Promise<Tokens>;
  erneuern(t: Tokens): Promise<Tokens>;
  /** Wie lange vor Ablauf soll erneuert werden? (ms) */
  erneuernVorAblauf: number;
  konto(accessToken: string): Promise<Konto>;
  veroeffentlichen(u: Upload): Promise<{ externe_id: string; externe_url?: string }>;
  videoStats(accessToken: string, kontoId: string, ids: string[]): Promise<Record<string, Zahlen>>;
  follower(accessToken: string, kontoId: string): Promise<number | null>;
}

const inSekunden = (s?: number) => (s ? new Date(Date.now() + s * 1000).toISOString() : null);
const form = (o: Record<string, string>) => new URLSearchParams(o);
const zahl = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(v));

// =====================================================================
// INSTAGRAM (Instagram API mit Instagram-Login, Business- oder Creator-Konto)
// =====================================================================
const IG = "https://graph.instagram.com/v23.0";

const instagram: Adapter = {
  erneuernVorAblauf: 7 * 24 * 3600 * 1000, // Token gilt 60 Tage, 7 Tage vorher erneuern

  authUrl(state) {
    const p = new URLSearchParams({
      enable_fb_login: "0",
      client_id: env("INSTAGRAM_APP_ID"),
      redirect_uri: callbackUrl(),
      response_type: "code",
      scope: [
        "instagram_business_basic",
        "instagram_business_content_publish",
        "instagram_business_manage_insights",
      ].join(","),
      state,
    });
    return `https://www.instagram.com/oauth/authorize?${p}`;
  },

  async codeEinloesen(code) {
    const kurz = await fetchJson("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: form({
        client_id: env("INSTAGRAM_APP_ID"),
        client_secret: env("INSTAGRAM_APP_SECRET"),
        grant_type: "authorization_code",
        redirect_uri: callbackUrl(),
        code,
      }),
    });
    const kurzToken = kurz.access_token ?? kurz.data?.[0]?.access_token;
    // Kurzlebiges Token (1 Std.) gegen langlebiges (60 Tage) tauschen
    const lang = await fetchJson(
      `https://graph.instagram.com/access_token?${new URLSearchParams({
        grant_type: "ig_exchange_token",
        client_secret: env("INSTAGRAM_APP_SECRET"),
        access_token: kurzToken,
      })}`,
    );
    return { access_token: lang.access_token, refresh_token: null, laeuft_ab: inSekunden(lang.expires_in) };
  },

  async erneuern(t) {
    const r = await fetchJson(
      `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${t.access_token}`,
    );
    return { access_token: r.access_token, refresh_token: null, laeuft_ab: inSekunden(r.expires_in) };
  },

  async konto(token) {
    const me = await fetchJson(`${IG}/me?fields=user_id,username&access_token=${token}`);
    return { externe_konto_id: String(me.user_id ?? me.id), konto_name: "@" + me.username };
  },

  async veroeffentlichen({ accessToken, kontoId, videoUrl, caption }) {
    // 1) Container anlegen – Instagram lädt das Video selbst von videoUrl
    const container = await fetchJson(`${IG}/${kontoId}/media`, {
      method: "POST",
      body: form({ media_type: "REELS", video_url: videoUrl, caption, share_to_feed: "true", access_token: accessToken }),
    });

    // 2) Warten, bis Instagram das Video verarbeitet hat (max. ca. 4 Minuten)
    for (let i = 0; i < 48; i++) {
      await sleep(5000);
      const s = await fetchJson(`${IG}/${container.id}?fields=status_code,status&access_token=${accessToken}`);
      if (s.status_code === "FINISHED") break;
      if (s.status_code === "ERROR" || s.status_code === "EXPIRED") {
        throw new Error(`Instagram konnte das Video nicht verarbeiten: ${s.status ?? s.status_code}`);
      }
      if (i === 47) throw new Error("Instagram-Verarbeitung dauert zu lange, später erneut versuchen");
    }

    // 3) Veröffentlichen
    const pub = await fetchJson(`${IG}/${kontoId}/media_publish`, {
      method: "POST",
      body: form({ creation_id: container.id, access_token: accessToken }),
    });
    let url: string | undefined;
    try {
      url = (await fetchJson(`${IG}/${pub.id}?fields=permalink&access_token=${accessToken}`)).permalink;
    } catch { /* Link ist optional */ }
    return { externe_id: String(pub.id), externe_url: url };
  },

  async videoStats(token, _kontoId, ids) {
    const out: Record<string, Zahlen> = {};
    for (const id of ids) {
      try {
        const r = await fetchJson(`${IG}/${id}/insights?metric=views,likes,comments,shares&access_token=${token}`);
        const wert = (name: string) => {
          const m = r.data?.find((d: any) => d.name === name);
          return zahl(m?.total_value?.value ?? m?.values?.[0]?.value);
        };
        out[id] = { aufrufe: wert("views"), likes: wert("likes"), kommentare: wert("comments"), shares: wert("shares") };
      } catch (e) {
        console.warn("Instagram-Statistik fehlgeschlagen", id, String(e));
      }
    }
    return out;
  },

  async follower(token) {
    const me = await fetchJson(`${IG}/me?fields=followers_count&access_token=${token}`);
    return zahl(me.followers_count);
  },
};

// =====================================================================
// TIKTOK (Content Posting API – Direct Post)
// Ohne bestandenes TikTok-Audit sind alle Posts nur PRIVAT sichtbar!
// =====================================================================
const TT = "https://open.tiktokapis.com/v2";

async function tiktok_(url: string, token: string, body?: unknown) {
  const r = await fetchJson(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.error && r.error.code && r.error.code !== "ok") {
    throw new Error(`TikTok: ${r.error.code} – ${r.error.message}`);
  }
  return r.data;
}

async function tiktokToken(params: Record<string, string>): Promise<Tokens> {
  const r = await fetchJson(`${TT}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_key: env("TIKTOK_CLIENT_KEY"), client_secret: env("TIKTOK_CLIENT_SECRET"), ...params }),
  });
  if (r.error) throw new Error(`TikTok-Login: ${r.error} – ${r.error_description}`);
  return { access_token: r.access_token, refresh_token: r.refresh_token, laeuft_ab: inSekunden(r.expires_in) };
}

const tiktok: Adapter = {
  erneuernVorAblauf: 30 * 60 * 1000, // Token gilt 24 Std.

  authUrl(state) {
    const p = new URLSearchParams({
      client_key: env("TIKTOK_CLIENT_KEY"),
      scope: "user.info.basic,user.info.stats,video.publish,video.list",
      response_type: "code",
      redirect_uri: callbackUrl(),
      state,
    });
    return `https://www.tiktok.com/v2/auth/authorize/?${p}`;
  },

  codeEinloesen(code) {
    return tiktokToken({ code, grant_type: "authorization_code", redirect_uri: callbackUrl() });
  },

  async erneuern(t) {
    if (!t.refresh_token) throw new Error("Kein TikTok-Refresh-Token – Konto neu verbinden");
    return tiktokToken({ grant_type: "refresh_token", refresh_token: t.refresh_token });
  },

  async konto(token) {
    const d = await tiktok_(`${TT}/user/info/?fields=open_id,display_name`, token);
    return { externe_konto_id: d.user.open_id, konto_name: d.user.display_name };
  },

  async veroeffentlichen({ accessToken, ladeBytes, caption }) {
    // Pflicht laut TikTok: vorher Infos zum Konto abfragen
    const info = await tiktok_(`${TT}/post/publish/creator_info/query/`, accessToken, {});
    const optionen: string[] = info.privacy_level_options ?? [];
    const gewuenscht = Deno.env.get("TIKTOK_PRIVACY") ?? "SELF_ONLY";
    const privacy = optionen.includes(gewuenscht) ? gewuenscht : optionen.includes("SELF_ONLY") ? "SELF_ONLY" : optionen[0];

    const bytes = await ladeBytes();
    const groesse = bytes.byteLength;
    // TikTok-Regel: Teile zwischen 5 und 64 MB, das letzte Teil nimmt den Rest auf
    const EINZELN_MAX = 64 * 1024 * 1024;
    const chunk = groesse <= EINZELN_MAX ? groesse : 10 * 1024 * 1024;
    const anzahl = groesse <= EINZELN_MAX ? 1 : Math.floor(groesse / chunk);

    const init = await tiktok_(`${TT}/post/publish/video/init/`, accessToken, {
      post_info: {
        title: caption.slice(0, 2200),
        privacy_level: privacy,
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
      },
      source_info: { source: "FILE_UPLOAD", video_size: groesse, chunk_size: chunk, total_chunk_count: anzahl },
    });

    for (let i = 0; i < anzahl; i++) {
      const start = i * chunk;
      const ende = i === anzahl - 1 ? groesse : start + chunk; // exklusiv
      const res = await fetch(init.upload_url, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
          "Content-Range": `bytes ${start}-${ende - 1}/${groesse}`,
        },
        body: bytes.slice(start, ende),
      });
      if (!res.ok && res.status !== 206) {
        throw new Error(`TikTok-Upload Teil ${i + 1}/${anzahl}: ${res.status} ${await res.text()}`);
      }
    }

    // Status abfragen (max. ca. 2 Minuten)
    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      const s = await tiktok_(`${TT}/post/publish/status/fetch/`, accessToken, { publish_id: init.publish_id });
      if (s.status === "PUBLISH_COMPLETE") {
        const postId = s.publicaly_available_post_id?.[0];
        return postId
          ? { externe_id: String(postId), externe_url: `https://www.tiktok.com/video/${postId}` }
          : { externe_id: `publish:${init.publish_id}` }; // privat gepostet -> keine öffentliche ID
      }
      if (s.status === "FAILED") throw new Error(`TikTok: Veröffentlichung fehlgeschlagen (${s.fail_reason})`);
    }
    // Noch in Bearbeitung – gilt trotzdem als hochgeladen
    return { externe_id: `publish:${init.publish_id}` };
  },

  async videoStats(token, _kontoId, ids) {
    const echte = ids.filter((id) => !id.startsWith("publish:"));
    const out: Record<string, Zahlen> = {};
    for (let i = 0; i < echte.length; i += 20) {
      const d = await tiktok_(
        `${TT}/video/query/?fields=id,view_count,like_count,comment_count,share_count`,
        token,
        { filters: { video_ids: echte.slice(i, i + 20) } },
      );
      for (const v of d.videos ?? []) {
        out[v.id] = { aufrufe: zahl(v.view_count), likes: zahl(v.like_count), kommentare: zahl(v.comment_count), shares: zahl(v.share_count) };
      }
    }
    return out;
  },

  async follower(token) {
    const d = await tiktok_(`${TT}/user/info/?fields=follower_count`, token);
    return zahl(d.user?.follower_count);
  },
};

// =====================================================================
// YOUTUBE (Data API v3) – Hochkant-Videos bis 3 Min. werden automatisch Shorts.
// Ohne bestandenes Google-Audit werden Uploads auf PRIVAT gesperrt!
// =====================================================================
const YT = "https://www.googleapis.com/youtube/v3";

async function googleToken(params: Record<string, string>, alt?: Tokens): Promise<Tokens> {
  const r = await fetchJson("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: form({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...params }),
  });
  return {
    access_token: r.access_token,
    refresh_token: r.refresh_token ?? alt?.refresh_token ?? null, // Google schickt es nur beim ersten Mal
    laeuft_ab: inSekunden(r.expires_in),
  };
}

const youtube: Adapter = {
  erneuernVorAblauf: 5 * 60 * 1000, // Token gilt 1 Std.

  authUrl(state) {
    const p = new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      redirect_uri: callbackUrl(),
      response_type: "code",
      scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
      access_type: "offline",
      prompt: "consent",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  },

  codeEinloesen(code) {
    return googleToken({ code, grant_type: "authorization_code", redirect_uri: callbackUrl() });
  },

  async erneuern(t) {
    if (!t.refresh_token) throw new Error("Kein Google-Refresh-Token – Konto neu verbinden");
    return googleToken({ grant_type: "refresh_token", refresh_token: t.refresh_token }, t);
  },

  async konto(token) {
    const r = await fetchJson(`${YT}/channels?part=snippet&mine=true`, { headers: { Authorization: `Bearer ${token}` } });
    const k = r.items?.[0];
    if (!k) throw new Error("Zu diesem Google-Konto gibt es keinen YouTube-Kanal");
    return { externe_konto_id: k.id, konto_name: k.snippet.title };
  },

  async veroeffentlichen({ accessToken, ladeBytes, titel, caption }) {
    const bytes = await ladeBytes();
    // 1) Upload-Sitzung starten
    const start = await fetch(`https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(bytes.byteLength),
        "X-Upload-Content-Type": "video/*",
      },
      body: JSON.stringify({
        snippet: { title: titel.slice(0, 100), description: caption.slice(0, 5000) },
        status: {
          privacyStatus: Deno.env.get("YOUTUBE_PRIVACY") ?? "public",
          selfDeclaredMadeForKids: false,
        },
      }),
    });
    if (!start.ok) throw new Error(`YouTube-Upload-Start: ${start.status} ${await start.text()}`);
    const uploadUrl = start.headers.get("Location")!;

    // 2) Datei hochladen
    const res = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": "video/*" }, body: bytes });
    if (!res.ok) throw new Error(`YouTube-Upload: ${res.status} ${await res.text()}`);
    const video = await res.json();
    return { externe_id: video.id, externe_url: `https://youtube.com/shorts/${video.id}` };
  },

  async videoStats(token, _kontoId, ids) {
    const out: Record<string, Zahlen> = {};
    for (let i = 0; i < ids.length; i += 50) {
      const r = await fetchJson(`${YT}/videos?part=statistics&id=${ids.slice(i, i + 50).join(",")}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      for (const v of r.items ?? []) {
        out[v.id] = {
          aufrufe: zahl(v.statistics.viewCount),
          likes: zahl(v.statistics.likeCount),
          kommentare: zahl(v.statistics.commentCount),
          shares: null, // gibt YouTube hier nicht heraus
        };
      }
    }
    return out;
  },

  async follower(token) {
    const r = await fetchJson(`${YT}/channels?part=statistics&mine=true`, { headers: { Authorization: `Bearer ${token}` } });
    return zahl(r.items?.[0]?.statistics?.subscriberCount);
  },
};

export const adapter: Record<Plattform, Adapter> = { instagram, tiktok, youtube };
