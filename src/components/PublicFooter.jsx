import { Link } from 'react-router-dom';

/** Pie de página de toda la app: enlaces legales y aviso de que no es un sitio oficial. */
export default function PublicFooter() {
  return (
    <footer className="border-t border-border/60 px-5 py-6 text-center text-xs text-muted-foreground space-y-2">
      <nav className="flex justify-center gap-4">
        <Link to="/privacidad" className="hover:text-foreground underline-offset-2 hover:underline">Aviso de privacidad</Link>
        <Link to="/terminos" className="hover:text-foreground underline-offset-2 hover:underline">Términos y condiciones</Link>
        <Link to="/reembolsos" className="hover:text-foreground underline-offset-2 hover:underline">Cancelación y reembolsos</Link>
      </nav>
      <p>
        Nexxus Tech es un proyecto estudiantil independiente. No es un sitio oficial ni tiene relación con el
        Tecnológico Nacional de México ni con el Instituto Tecnológico de Saltillo.
      </p>
    </footer>
  );
}
