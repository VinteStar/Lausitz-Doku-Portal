// Gesichtserkennung direkt auf dem Handy (MediaPipe, Open Source).
// Das Kamerabild verlässt dabei NICHT das Gerät – geladen wird nur das kleine Modell.

import type { FaceDetector } from "@mediapipe/tasks-vision";

const VERSION = "1.5.0"; // muss zur installierten Version von @mediapipe/tasks-vision passen
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODELL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

let laden: Promise<FaceDetector | null> | null = null;

/** Lädt den Gesichtsdetektor einmalig. Gibt null zurück, wenn das Gerät es nicht kann. */
export function gesichtsDetektor(): Promise<FaceDetector | null> {
  if (!laden) {
    laden = (async () => {
      try {
        const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
        const vision = await FilesetResolver.forVisionTasks(WASM);
        const erstellen = (delegate: "GPU" | "CPU") =>
          FaceDetector.createFromOptions(vision, {
            baseOptions: { modelAssetPath: MODELL, delegate },
            runningMode: "VIDEO",
            minDetectionConfidence: 0.5,
          });
        try {
          return await erstellen("GPU");
        } catch {
          return await erstellen("CPU");
        }
      } catch (e) {
        console.warn("Gesichtserkennung nicht verfügbar", e);
        return null;
      }
    })();
  }
  return laden;
}

export interface Gesichtslage {
  gefunden: boolean;
  breiteAnteil: number; // Gesichtsbreite / Bildbreite
  mitteX: number;       // 0 = links, 1 = rechts
  mitteY: number;
  abgeschnitten: boolean;
}

export function gesichtPruefen(detektor: FaceDetector, video: HTMLVideoElement): Gesichtslage {
  const w = video.videoWidth;
  const h = video.videoHeight;
  const leer = { gefunden: false, breiteAnteil: 0, mitteX: 0.5, mitteY: 0.5, abgeschnitten: false };
  if (!w || !h) return leer;
  const res = detektor.detectForVideo(video, performance.now());
  const box = res.detections?.[0]?.boundingBox;
  if (!box) return leer;
  const rand = 0.01;
  return {
    gefunden: true,
    breiteAnteil: box.width / w,
    mitteX: (box.originX + box.width / 2) / w,
    mitteY: (box.originY + box.height / 2) / h,
    abgeschnitten:
      box.originX < w * rand ||
      box.originY < h * rand ||
      box.originX + box.width > w * (1 - rand) ||
      box.originY + box.height > h * (1 - rand),
  };
}

/** Übersetzt die Lage des Gesichts in einen Hinweis für die Person vor der Kamera */
export function abstandsHinweis(g: Gesichtslage, gespiegelt: boolean): string | null {
  if (!g.gefunden) return null;
  if (g.abgeschnitten) return "Gesicht ist abgeschnitten – Handy etwas weiter weg halten";
  if (g.breiteAnteil > 0.55) return "Zu nah dran – etwa eine Armlänge Abstand";
  if (g.breiteAnteil < 0.12) return "Etwas näher ran";
  const dx = g.mitteX - 0.5;
  // In der gespiegelten Vorschau ist links/rechts vertauscht
  const nachRechts = gespiegelt ? dx < 0 : dx > 0;
  if (Math.abs(dx) > 0.2) return nachRechts ? "Etwas mehr nach links in die Mitte" : "Etwas mehr nach rechts in die Mitte";
  if (g.mitteY > 0.65) return "Handy etwas tiefer halten (Gesicht ist zu weit unten)";
  return null;
}
