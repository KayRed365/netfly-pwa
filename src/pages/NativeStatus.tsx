import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import NativeDiagnostics from '@/components/pwa/NativeDiagnostics';
import '@/styles/profiles.css';

export default function NativeStatus() {
  return (
    <>
      <Navbar />
      <div className="set-page">
        <Link to="/settings" className="pf-btn mb-5 inline-flex">
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Retour
        </Link>
        <div className="set-head">
          <div>
            <p className="text-xl font-semibold">État de l'application native</p>
            <p className="text-[13px] text-white/45">Vérifie la liaison OTA, la version et les extensions disponibles sur cet appareil.</p>
          </div>
        </div>
        <section className="set-sec">
          <h2>Diagnostic</h2>
          <div className="set-card"><NativeDiagnostics /></div>
        </section>
      </div>
    </>
  );
}
