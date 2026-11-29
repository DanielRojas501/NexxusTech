import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "@/api/apiClient";
import { Loader2, MailCheck, AlertTriangle } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";

/** Destino del enlace del correo de verificación. No exige sesión: puede abrirse en otro dispositivo. */
export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get("token"));
  const [state, setState] = useState(token ? "loading" : "error");
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return; // StrictMode monta dos veces y el token es de un solo uso
    started.current = true;
    window.history.replaceState(null, "", window.location.pathname); // que el token no quede en el historial
    api.auth
      .verifyEmail(token)
      .then(() => setState("ok"))
      .catch((err) => {
        setError(err.message || "No se pudo confirmar el correo.");
        setState("error");
      });
  }, [token]);

  if (state === "loading") {
    return (
      <AuthLayout icon={Loader2} title="Confirmando tu correo…" subtitle="Un momento.">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </AuthLayout>
    );
  }

  if (state === "ok") {
    return (
      <AuthLayout
        icon={MailCheck}
        title="Correo confirmado"
        subtitle="Ya puedes preguntarle a Profe Bot."
        footer={<Link to="/" className="text-primary font-medium hover:underline">Ir al inicio</Link>}
      >
        <p className="text-sm text-foreground">Si tenías la app abierta en otra pestaña, vuelve a hacer tu pregunta.</p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      icon={AlertTriangle}
      title="El enlace no funciona"
      subtitle="Está incompleto, ya se usó o venció (duran 24 horas)."
      footer={<Link to="/" className="text-primary font-medium hover:underline">Ir al inicio</Link>}
    >
      <p className="text-sm text-foreground">
        {error || "Pide un enlace nuevo desde Profe Bot y ábrelo desde el correo más reciente."}
      </p>
    </AuthLayout>
  );
}
