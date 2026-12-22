# Privacidad

Pi Roam Mobile es una app para abrir tu propio Pi. No tiene servidor propio, cuentas, publicidad, analítica ni reportes de
fallos. Tus sesiones, archivos y claves están en tu Pi, y el teléfono habla con él.

## Qué guarda el teléfono

El acceso a tu Pi (o la credencial de Radius) y tus preferencias de avisos, en el Keychain o Keystore. La página de Pi
guarda además sus datos de uso en el almacenamiento privado de la app. Se borran al desinstalarla.

## Qué pasa por las cuentas de quien publica la app

Solo los avisos. Tu Pi los manda a [Expo](https://docs.expo.dev/push-notifications/faq/), que los entrega por Firebase
Cloud Messaging (Google) o APNs (Apple), en los proyectos de quien compiló la app que instalaste.

| Dato | ¿Sale de tu Pi? |
| --- | --- |
| Conversaciones, archivos, claves, dirección de tu Pi | Nunca en un aviso |
| Que un agente respondió o falló, y cuándo | Sí |
| Identificador de la sesión (un código al azar con la hora en que se creó) | Sí. No abre nada sin acceso a tu Pi |
| Identificador de avisos de tu teléfono | Sí: es a quién se le entrega |
| Nombre de la sesión y comienzo de la respuesta | **Solo si lo prendés** en los ajustes de la app |

El cifrado es por tramos: Expo, Google o Apple podrían leer ese aviso. Expo dice que no guarda su contenido más de lo que
tarda en entregarlo. Un aviso sin entregar se descarta a las 12 horas. Expo ve también la dirección de internet de tu Pi,
como cualquier servidor al que se conecta.

Quien publica la app ve cantidades en sus consolas (cuántos avisos, cuántos teléfonos), no de quién son ni qué dicen.

## Otros servicios

- **Radius**, si entrás por ahí: tu conexión pasa por sus servidores y por Cloudflare, sin cifrado de punta a punta. Con
  Tailscale nadie en el medio la ve.
- **Google ML Kit** lee el código QR en el teléfono. La imagen no sale de él; Google recibe
  [datos técnicos de uso](https://developers.google.com/ml-kit/terms) de esa biblioteca.

## Dejar de recibir avisos

Apagalos en la app o cerrá la sesión: tu Pi olvida el teléfono. Si lo perdiste, terminá su sesión desde tu Pi, en
**Inicios de sesión y seguridad**; si entraba por Radius, quitá también ese acceso en Radius.
