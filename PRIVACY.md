# Privacidad

Pi Roam Mobile es una app para abrir tu propio Pi. No tiene servidor propio, cuentas, publicidad, analítica ni reportes de
fallos. Tus sesiones, archivos y claves están en tu Pi, y el teléfono habla con él.

## Qué guarda el teléfono

El acceso a tu Pi (o la credencial de Radius) y tus preferencias de avisos, en el Keychain o Keystore, y la
clave que abre los avisos, en el almacenamiento privado de la app. La página de Pi
guarda además sus datos de uso en el almacenamiento privado de la app. Se borran al desinstalarla.

## Qué guarda tu Pi para avisarte

De cada teléfono: su identificador de avisos, la parte pública de su clave, a qué inicio de sesión pertenece y tus
preferencias. Para no perder avisos si falla un envío o el Pi se reinicia, también la hora de la última respuesta y falla
vistas de cada sesión y, de cada aviso pendiente, los identificadores de la sesión y la conversación, si respondió o
falló (con un código del motivo), la hora, a qué teléfonos les falta, cuándo les toca y cuántos envíos quedaron en duda.
No guarda el texto de tus conversaciones, el de los avisos ni los nombres de las sesiones. Un pendiente se borra al
enviarse, o a las 12 horas; las horas vistas, cuando el plugin arranca y tienen más de 12.

## Qué pasa por las cuentas de quien publica la app

Solo los avisos. Tu Pi los manda a [Expo](https://docs.expo.dev/push-notifications/faq/), que los entrega por Firebase
Cloud Messaging (Google) o APNs (Apple), en los proyectos de quien compiló la app que instalaste.

| Dato | ¿Sale de tu Pi? |
| --- | --- |
| Conversaciones, archivos, claves, dirección de tu Pi | Nunca en un aviso |
| Que hubo una novedad, y cuándo | Sí |
| Identificador de avisos de tu teléfono | Sí: es a quién se le entrega |
| Proyecto, sesión, si terminó, falló o necesita algo, y el resumen | **Solo cifrado**: lo abre tu teléfono y nadie más |

Cada teléfono crea su propia clave y le da a tu Pi la parte pública. Tu Pi cifra cada aviso con ella (ECDH P-256, HKDF y
AES-256-GCM) y la app lo abre en el teléfono; la parte privada nunca sale de ahí. El resumen se arma en tu Pi, a partir de
la respuesta y sin consultar a ningún modelo. Android lo muestra en la pantalla bloqueada según tus ajustes de Android; si
apagás el detalle en la app, el aviso solo dice que un agente respondió.

Sin detalle, con una app anterior a la 0.5 o en iPhone (todavía), el aviso no va cifrado: dice "Un agente respondió" o que
se detuvo, y lleva el identificador de la sesión, un código que no abre nada sin acceso a tu Pi.

Cuando se juntan más de tres avisos atrasados, llega uno solo, tampoco cifrado: dice "Hubo novedades en varias sesiones",
sin decir cuáles ni cuántas.

Si un envío falla, tu Pi lo reintenta. Un aviso sin entregar se descarta a las 12 horas. Expo ve también la dirección de
internet de tu Pi, como cualquier servidor al que se conecta.

Quien publica la app ve cantidades en sus consolas (cuántos avisos, cuántos teléfonos), no de quién son ni qué dicen.

## Otros servicios

- **Radius**, si entrás por ahí: tu conexión pasa por sus servidores y por Cloudflare, sin cifrado de punta a punta. Con
  Tailscale nadie en el medio la ve.
- **Google ML Kit** lee el código QR en el teléfono. La imagen no sale de él; Google recibe
  [datos técnicos de uso](https://developers.google.com/ml-kit/terms) de esa biblioteca.

## Dejar de recibir avisos

Apagalos en la app o cerrá la sesión: tu Pi olvida el teléfono. Si lo perdiste, terminá su sesión desde tu Pi, en
**Inicios de sesión y seguridad**; si entraba por Radius, quitá también ese acceso en Radius.
