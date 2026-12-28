import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Beitreten from "./pages/Beitreten";
import KundenListe from "./pages/KundenListe";
import Firma from "./pages/Firma";
import KontenRueckkehr from "./pages/KontenRueckkehr";
import Aufnahme from "./pages/Aufnahme";

export default function App() {
  const { session, profil, laedt } = useAuth();
  const ort = useLocation();

  if (laedt) return <div className="zentriert"><div className="lader" />Lädt …</div>;
  if (!session) return <Login />;
  if (!profil) return <div className="zentriert">Profil wird angelegt … bitte Seite neu laden.</div>;

  // Kunde ohne Firma -> Einladungscode eingeben
  if (profil.rolle === "kunde" && !profil.company_id) {
    return (
      <Layout>
        <Beitreten />
      </Layout>
    );
  }

  const istAdmin = profil.rolle === "admin";

  // Kamera-Seite: Vollbild ohne Kopfzeile
  if (ort.pathname.startsWith("/aufnahme/")) {
    return (
      <Routes>
        <Route path="/aufnahme/:taskId" element={<Aufnahme />} />
      </Routes>
    );
  }

  return (
    <Layout>
      <Routes>
        {istAdmin ? (
          <>
            <Route path="/" element={<KundenListe />} />
            <Route path="/firma/:id/:tab?" element={<Firma />} />
          </>
        ) : (
          <Route path="/:tab?" element={<Firma eigeneFirma={profil.company_id!} />} />
        )}
        <Route path="/konten" element={<KontenRueckkehr />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
