import { NavLink, Outlet } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';

const TABS = [
  { to: '/admin/moderacion', label: 'Moderación' },
  { to: '/admin/asesores', label: 'Asesores' },
  { to: '/admin/contenido', label: 'Contenido' },
  { to: '/admin/pagos', label: 'Pagos' },
  { to: '/admin/embudo', label: 'Embudo' },
];

/** Marco de /admin/*: sin role = 'admin' no se ve nada (el servidor responde 403 de todos modos). */
export default function AdminShell() {
  const { user } = useAuth();
  if (user?.role !== 'admin') {
    return <div className="panel py-16 text-center text-sm text-muted-foreground">Esta sección es solo para administradores.</div>;
  }
  return (
    <div className="space-y-8">
      <nav className="flex flex-wrap items-center gap-2">
        <ShieldAlert className="w-4 h-4 text-primary" />
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to}
            className={({ isActive }) => `px-3 py-1.5 rounded-lg text-sm ${isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary'}`}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
