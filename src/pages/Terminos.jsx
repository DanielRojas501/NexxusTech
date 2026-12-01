import { Link } from 'react-router-dom';
import LegalPage from '@/components/LegalPage';

/** BORRADOR de los términos y condiciones. Debe revisarlo un abogado antes de quitar "borrador" de TERMS_VERSION. */
export default function Terminos() {
  return (
    <LegalPage title="Términos y condiciones">
      <h2>1. Qué es Nexxus Tech</h2>
      <p>
        Nexxus Tech es una plataforma de estudio para materias de ingeniería: ejercicios con pista, simulacros,
        simuladores, un tutor de inteligencia artificial (Profe Bot) y un directorio de asesores. La opera
        [NOMBRE COMPLETO O RAZÓN SOCIAL DEL RESPONSABLE].
      </p>
      <p>
        Es un proyecto estudiantil independiente. <strong>No es un sitio oficial</strong> del Tecnológico Nacional de
        México ni del Instituto Tecnológico de Saltillo, y no habla en su nombre.
      </p>

      <h2>2. Tu cuenta</h2>
      <ul>
        <li>Debes dar un correo que sea tuyo y mantener tu contraseña en secreto. Eres responsable de lo que se haga con tu cuenta.</li>
        <li>Para usar Profe Bot necesitas confirmar tu correo.</li>
        <li>Si eres menor de edad, necesitas el permiso de tu madre, padre o tutor.</li>
      </ul>

      <h2>3. Uso aceptable</h2>
      <p>Al usar la plataforma te comprometes a no:</p>
      <ul>
        <li>Publicar opiniones, calificaciones o comentarios sobre la persona de un profesor. En Cátedra solo se comparten datos del formato de evaluación.</li>
        <li>Subir exámenes vigentes, material con derechos de autor sin permiso ni datos personales de otras personas.</li>
        <li>Usar Profe Bot o las asesorías para hacer trampa en una evaluación mientras la presentas.</li>
        <li>Intentar saltarte los límites de uso, acceder a cuentas ajenas o afectar el funcionamiento del servicio.</li>
      </ul>
      <p>Podemos retirar contenido y suspender cuentas que incumplan estas reglas.</p>

      <h2>4. Contenido académico y Profe Bot</h2>
      <p>
        Hacemos lo posible para que los ejercicios y explicaciones sean correctos, pero pueden tener errores. Profe Bot es
        una inteligencia artificial: da pistas, no respuestas, y también se puede equivocar. Verifica lo importante con tus
        apuntes o con tu profesor. Si encuentras un error, avísanos.
      </p>
      <p>Profe Bot tiene un límite diario de preguntas por cuenta.</p>

      <h2>5. Asesorías</h2>
      <p>
        Los asesores son personas independientes, no empleados de Nexxus Tech. Mientras el pago en línea no esté disponible,
        enviar una solicitud comparte tu correo con el asesor y ustedes acuerdan la sesión y el pago directamente; Nexxus Tech
        no interviene en ese acuerdo. Cuando pagas en línea, el pago queda protegido por la plataforma y se rige por
        la <Link to="/reembolsos" className="underline">política de cancelación y reembolso</Link>.
      </p>

      <h2>6. Pagos y reembolsos</h2>
      <p>
        Los pagos se procesan con Stripe. El Pase de Parcial y el Premium semestral son pagos únicos: no se renuevan
        solos. Si un cobro no corresponde a una compra o reserva válida, se reembolsa automáticamente. Las cancelaciones y
        reembolsos siguen la <Link to="/reembolsos" className="underline">política de cancelación y reembolso</Link>.
        Para cualquier aclaración escribe a [CORREO DE CONTACTO].
      </p>

      <h2>7. Propiedad intelectual</h2>
      <p>
        El contenido, los simuladores y el diseño de Nexxus Tech son de sus autores. Puedes usarlos para estudiar, pero no
        copiarlos ni revenderlos. Lo que tú publicas sigue siendo tuyo; nos das permiso de mostrarlo dentro de la plataforma.
      </p>

      <h2>8. Responsabilidad</h2>
      <p>
        El servicio se ofrece tal como está. No garantizamos que estudiar con la plataforma te haga aprobar una materia, ni
        que funcione sin interrupciones. En la medida que la ley lo permita, nuestra responsabilidad se limita a lo que
        hayas pagado en los últimos tres meses.
      </p>

      <h2>9. Cambios y terminación</h2>
      <p>
        Podemos cambiar estos términos; publicaremos la nueva versión con su fecha. Puedes dejar de usar la plataforma y
        pedir que borremos tu cuenta en cualquier momento (ver el <Link to="/privacidad" className="text-primary underline">aviso de privacidad</Link>).
      </p>

      <h2>10. Ley aplicable</h2>
      <p>
        Estos términos se rigen por las leyes de México. Para cualquier controversia, las partes se someten a los
        tribunales de Saltillo, Coahuila, sin perjuicio de los derechos que te da la Ley Federal de Protección al Consumidor.
      </p>
    </LegalPage>
  );
}
