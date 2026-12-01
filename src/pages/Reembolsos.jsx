import { Link } from 'react-router-dom';
import LegalPage from '@/components/LegalPage';

/** BORRADOR de la política de cancelación y reembolso (decisión 8 de la Fase 4). Debe revisarla un abogado. */
export default function Reembolsos() {
  return (
    <LegalPage title="Cancelación y reembolsos">
      <h2>1. Pase de Parcial y Premium semestral</h2>
      <ul>
        <li>Son pagos únicos: no se renuevan ni se cobran otra vez.</li>
        <li>El Pase de Parcial dura 14 días desde que se acredita el pago y vale solo para la materia que elegiste.</li>
        <li>El Premium semestral vale para todas las materias hasta la fecha de fin de semestre que ves antes de pagar.</li>
        <li>
          Si pagas por transferencia (SPEI), el acceso se activa cuando el banco confirma el depósito, no al terminar el
          checkout. Si la transferencia no llega, no se te cobra nada.
        </li>
        <li>
          <strong>Reembolso completo</strong> si lo pides dentro de las primeras 48 horas y usaste 3 fotos o menos.
          Escríbenos a [CORREO DE CONTACTO] con el correo de tu cuenta.
        </li>
        <li>Al reembolsarse una compra, el acceso que daba termina en ese momento.</li>
      </ul>

      <h2>2. Asesorías pagadas en línea</h2>
      <ul>
        <li>Pagas la tarifa del asesor más un cargo por servicio del 15 %. El asesor recibe su tarifa completa.</li>
        <li>El pago queda retenido por la plataforma hasta que la sesión se imparte.</li>
        <li><strong>Cancelas con 12 horas o más de anticipación:</strong> reembolso completo, automático.</li>
        <li>
          <strong>Cancelas con menos de 12 horas:</strong> se te reembolsa el 50 %. El asesor recibe la mitad de su tarifa
          por la hora que apartó.
        </li>
        <li><strong>Cancela el asesor:</strong> reembolso completo, sin importar la anticipación.</li>
        <li>
          <strong>El asesor no se presenta:</strong> escríbenos dentro de las 24 horas siguientes a la hora de la sesión y te
          reembolsamos completo. Pasadas 24 horas desde que el asesor marca la sesión como impartida, el pago se le libera.
        </li>
      </ul>

      <h2>3. Cómo se hace el reembolso</h2>
      <p>
        Los reembolsos se hacen al mismo medio de pago con Stripe. Con tarjeta suelen verse en 5 a 10 días hábiles,
        según tu banco. Si tienes una aclaración, revisa también los{' '}
        <Link to="/terminos" className="underline">términos y condiciones</Link>.
      </p>
    </LegalPage>
  );
}
