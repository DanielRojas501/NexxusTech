import LegalPage from '@/components/LegalPage';

/**
 * BORRADOR del aviso de privacidad (LFPDPPP). Describe lo que el código realmente recaba y a quién
 * se transfiere. Debe revisarlo un abogado antes de quitar "borrador" de TERMS_VERSION.
 */
export default function Privacidad() {
  return (
    <LegalPage title="Aviso de privacidad">
      <h2>1. Responsable</h2>
      <p>
        [NOMBRE COMPLETO O RAZÓN SOCIAL DEL RESPONSABLE], con domicilio en [DOMICILIO], es responsable del uso y
        protección de tus datos personales en Nexxus Tech. Contacto para privacidad: [CORREO DE CONTACTO].
      </p>
      <p>
        Nexxus Tech es un proyecto estudiantil independiente. No es un sitio oficial del Tecnológico Nacional de México
        ni del Instituto Tecnológico de Saltillo, y no recibe ni comparte datos con esas instituciones.
      </p>

      <h2>2. Datos que recabamos</h2>
      <ul>
        <li><strong>Cuenta:</strong> correo electrónico, contraseña (guardada solo como hash; nunca en texto claro) y, si lo agregas, tu nombre.</li>
        <li><strong>Uso académico:</strong> ejercicios resueltos, avance por materia, resultados de simulacros, puntos (XP) y racha de estudio.</li>
        <li><strong>Profe Bot:</strong> las preguntas que escribes, el contexto del ejercicio en el que estás y las respuestas del tutor. Se guardan para continuar la conversación.</li>
        <li><strong>Fotos de ejercicios ("Me atoré"):</strong> la foto se envía al proveedor de IA para leerla y <strong>no se guarda</strong>; solo conservamos la transcripción en texto de los pasos y la pista. Evita que en la foto aparezcan tu nombre, tu matrícula o tu cara.</li>
        <li><strong>Contenido que publicas:</strong> lo que compartes en Cátedra y, si te registras como asesor, tu perfil público (nombre, descripción, materias, tarifa y foto si la agregas).</li>
        <li><strong>Asesorías y pagos:</strong> fecha, duración y monto de las reservas. Los datos de tu tarjeta los recibe y guarda Stripe; nosotros no los vemos ni los almacenamos.</li>
        <li><strong>Datos técnicos:</strong> dirección IP, que usamos para limitar intentos de acceso y prevenir abusos, y que se borra en un plazo de horas.</li>
        <li><strong>En tu navegador:</strong> tu sesión, tus preferencias de apariencia y, si exploras sin cuenta, tu avance local. Se guardan en el almacenamiento local de tu navegador y puedes borrarlos cuando quieras.</li>
      </ul>
      <p>No recabamos datos personales sensibles. No subas a la plataforma fotos o textos con datos de otras personas.</p>

      <h2>3. Para qué los usamos</h2>
      <p>Finalidades necesarias para darte el servicio:</p>
      <ul>
        <li>Crear y proteger tu cuenta, verificar tu correo y restablecer tu contraseña.</li>
        <li>Guardar tu avance, tu racha y tus resultados.</li>
        <li>Darte pistas con Profe Bot y aplicar el límite diario de uso.</li>
        <li>Procesar pagos, reembolsos y reservas de asesoría.</li>
        <li>Prevenir fraude, abuso y accesos no autorizados.</li>
      </ul>
      <p>
        Finalidad adicional (puedes negarte escribiendo a [CORREO DE CONTACTO], sin que eso afecte el servicio):
        mejorar el contenido y las pistas a partir de estadísticas de uso que no te identifican.
      </p>

      <h2>4. Con quién compartimos tus datos</h2>
      <p>Solo con proveedores que nos ayudan a operar la plataforma, y únicamente lo necesario para cada servicio:</p>
      <ul>
        <li><strong>Railway</strong> (alojamiento del servidor y la base de datos, en Estados Unidos).</li>
        <li><strong>[PROVEEDOR DE IA DE TEXTO: confirmar, hoy OpenAI]</strong>: recibe tus preguntas a Profe Bot y el contexto del ejercicio para generar la pista. No le enviamos tu correo ni tu nombre.</li>
        <li><strong>Anthropic</strong>: recibe la foto de tu ejercicio para ubicar el paso donde fallaste. No le enviamos tu correo ni tu nombre.</li>
        <li><strong>El asesor que elijas</strong>: si le envías una solicitud de asesoría, le compartimos tu correo para que se pongan de acuerdo.</li>
        <li><strong>Stripe</strong>: procesa los pagos.</li>
        <li><strong>Resend</strong>: envía los correos de verificación y de restablecimiento de contraseña.</li>
      </ul>
      <p>
        Algunos de estos proveedores están fuera de México. No vendemos tus datos ni los compartimos con terceros para
        publicidad. Fuera de estos casos, solo los entregaríamos si una autoridad competente lo requiere conforme a la ley.
      </p>

      <h2>5. Tus derechos (ARCO) y cómo ejercerlos</h2>
      <p>
        Puedes acceder a tus datos, rectificarlos, cancelarlos u oponerte a su uso, así como revocar tu consentimiento,
        escribiendo a [CORREO DE CONTACTO] desde el correo de tu cuenta. Indica qué derecho quieres ejercer. Te
        responderemos en un máximo de 20 días hábiles. Si borras tu cuenta, eliminamos tus datos, salvo los registros de
        pagos que la ley nos obliga a conservar.
      </p>

      <h2>6. Cambios a este aviso</h2>
      <p>
        Si cambia este aviso, publicaremos la nueva versión en esta página con su fecha. Si el cambio afecta a cómo usamos
        tus datos, te lo avisaremos al entrar a la plataforma.
      </p>
    </LegalPage>
  );
}
