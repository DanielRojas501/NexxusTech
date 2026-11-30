import { lazy, Suspense } from 'react'
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import PageNotFound from '@/lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import ScrollToTop from '@/components/ScrollToTop';
import ProtectedRoute from '@/components/ProtectedRoute';
import AppLayout from '@/components/layout/AppLayout';
import { isAuthPage } from '@/lib/authReturnTo';

// Cada página se descarga solo cuando se visita (code-splitting por ruta).
// Así Three.js, KaTeX, los simuladores y el editor no viajan en el bundle inicial.
const Login = lazy(() => import('@/pages/Login'));
const Register = lazy(() => import('@/pages/Register'));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const VerifyEmail = lazy(() => import('@/pages/VerifyEmail'));
const Landing = lazy(() => import('@/pages/Landing'));
const Privacidad = lazy(() => import('@/pages/Privacidad'));
const Terminos = lazy(() => import('@/pages/Terminos'));
const Reembolsos = lazy(() => import('@/pages/Reembolsos'));
const Planes = lazy(() => import('@/pages/Planes'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Subject = lazy(() => import('@/pages/Subject'));
const Lab = lazy(() => import('@/pages/Lab'));
const Exam = lazy(() => import('@/pages/Exam'));
const Catedra = lazy(() => import('@/pages/Catedra'));
const Tutor = lazy(() => import('@/pages/Tutor'));
const Asesores = lazy(() => import('@/pages/Asesores'));
const Moderacion = lazy(() => import('@/pages/admin/Moderacion'));
const AdminAsesores = lazy(() => import('@/pages/admin/Asesores'));
const AdminPagos = lazy(() => import('@/pages/admin/Pagos'));
const AdminEmbudo = lazy(() => import('@/pages/admin/Embudo'));
const AdminContenido = lazy(() => import('@/pages/admin/Contenido'));
import AdminShell from '@/components/admin/AdminShell';

/** Sin sesión: "/" es la landing pública; cualquier otra página de la app pide iniciar sesión. */
const Unauthenticated = () => (useLocation().pathname === '/' ? <Landing /> : <Navigate to="/login" replace />);

const PageSpinner = () => (
  <div className="fixed inset-0 flex items-center justify-center bg-background">
    <div className="w-8 h-8 border-4 border-slate-700 border-t-cyan-400 rounded-full animate-spin"></div>
  </div>
);

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, navigateToLogin } = useAuth();

  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background">
        <div className="w-8 h-8 border-4 border-slate-700 border-t-cyan-400 rounded-full animate-spin"></div>
      </div>
    );
  }

  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required' && !isAuthPage()) {
      // En las páginas públicas (/, /login, /privacidad…) se muestra la pantalla; redirigir generaba /login?returnTo=%2Flogin.
      navigateToLogin();
      return null;
    }
  }

  return (
    <Suspense fallback={<PageSpinner />}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verificar-correo" element={<VerifyEmail />} />
      <Route path="/privacidad" element={<Privacidad />} />
      <Route path="/terminos" element={<Terminos />} />
      <Route path="/reembolsos" element={<Reembolsos />} />
      {/* "/" es la landing para quien no tiene sesión y el inicio para quien sí (o explora como invitado). */}
      <Route element={<ProtectedRoute unauthenticatedElement={<Unauthenticated />} />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/materia/:id" element={<Subject />} />
          <Route path="/laboratorio" element={<Lab />} />
          <Route path="/examen" element={<Exam />} />
          <Route path="/catedra" element={<Catedra />} />
          <Route path="/tutor" element={<Tutor />} />
          <Route path="/asesores" element={<Asesores />} />
          <Route path="/planes" element={<Planes />} />
          {/* Solo role = 'admin' (el servidor también responde 403 a cualquier otro). */}
          <Route path="/admin" element={<AdminShell />}>
            <Route path="moderacion" element={<Moderacion />} />
            <Route path="asesores" element={<AdminAsesores />} />
            <Route path="contenido" element={<AdminContenido />} />
            <Route path="pagos" element={<AdminPagos />} />
            <Route path="embudo" element={<AdminEmbudo />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<PageNotFound />} />
    </Routes>
    </Suspense>
  );
};


function App() {

  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <ScrollToTop />
          <AuthenticatedApp />
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App