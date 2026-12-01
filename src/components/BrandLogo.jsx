/** Monograma + wordmark de Nexxus Tech. `compact` oculta el texto en pantallas angostas. */
export default function BrandLogo({ className = '', compact = false }) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <img src="/logo-mark.png" alt="" width="36" height="36" className="w-9 h-9 rounded-lg ring-1 ring-dorado-500/40 shadow-lg shadow-dorado-500/20" />
      <span aria-hidden="true" className={`${compact ? 'hidden md:flex' : 'flex'} flex-col leading-none font-heading`}>
        <span className="font-bold text-lg tracking-[0.08em]">NEXXUS</span>
        <span className="text-[10px] font-semibold tracking-[0.45em] text-dorado-400">TECH</span>
      </span>
      <span className="sr-only">Nexxus Tech</span>
    </span>
  );
}
