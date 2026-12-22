# Pi Roam Mobile

Cliente nativo de Pi Roam para iOS y Android, con notificaciones push. Son dos partes:

| Carpeta | Qué es |
| --- | --- |
| `plugin/` | `ram4.mobile`, el plugin que se instala en tu Pi: la API que usa la app y el envío de notificaciones. [Detalle](plugin/README.md) |
| `app/` | La app, en React Native con Expo SDK 58 |

```text
 teléfono ──https + token──▶ tu Pi (plugin ram4.mobile)
     ▲                            │ un agente respondió o falló
     └── Apple / Google ◀── Expo ◀┘
```

La app muestra la página de tu Pi, así que tiene lo mismo que el navegador, con tus plugins incluidos. Lo nativo es lo
que una página no puede hacer: iniciar sesión con el QR, guardar el acceso en el Keychain o Keystore, las notificaciones
y abrir la sesión de la que tocás.

## 1. Instalar el plugin

Funciona con Pi Roam 1.10.0 o posterior. Va en el Pi donde corren tus sesiones, no en el dispositivo que lo mira.

En Pi: **Plugins** → **Add plugin**, con la ruta de este repositorio en la máquina donde corre tu Pi (o su dirección de
git). Después, **Apply**.

## 2. Que el teléfono llegue a tu Pi

La app necesita una dirección https. Con Tailscale en la compu y en el teléfono:

```sh
tailscale serve --bg <puerto de Pi>   # el que imprime `pi-roam`
tailscale serve status                # muestra https://<compu>.<tailnet>.ts.net
```

Agregá ese nombre, sin `https://`, en Pi: **Global** → **Settings** → **Public address**. Solo tus dispositivos de
Tailscale llegan a él. El acceso remoto por Radius no sirve para la app: no permite iniciar sesión con un enlace.

## 3. Compilar la app

Las notificaciones usan identificadores y credenciales que tienen que ser tuyos.

```sh
cd app
npm install
npx eas-cli login
npx eas-cli init          # crea el proyecto y muestra su id
```

Guardá en EAS (`npx eas-cli env:create`, en los entornos que compiles) estas variables:

| Variable | Valor |
| --- | --- |
| `EAS_PROJECT_ID` | el id que mostró `init` |
| `PI_APP_ID` | tu identificador, como `com.tunombre.piroam` (por defecto `dev.ram4.piroam`) |
| `GOOGLE_SERVICES_JSON` | el `google-services.json` de Android, como variable de tipo archivo |

**Android:** creá un proyecto de Firebase con ese identificador, bajá `google-services.json` y subí la clave de cuenta
de servicio (FCM V1) con `npx eas-cli credentials`. Compilá con `npx eas-cli build -p android --profile preview`: da un
APK para instalar.

**iOS:** hace falta una cuenta paga de Apple Developer; EAS crea la clave de APNs. Registrá el teléfono con
`npx eas-cli device:create` y compilá con `npx eas-cli build -p ios --profile preview`. No necesitás Xcode.

## 4. Entrar

En Pi: **Your settings** → **Sign-ins and security** → **Sign in another device**. Escaneá el código con la app y
probá las notificaciones en **Tu configuración** → **Este teléfono** → **Ajustes del teléfono**.

## Desarrollo

```sh
npm install --ignore-scripts
npm run check && npm test     # el plugin, contra un Pi real temporal y un Expo simulado
npm run demo                  # un Pi descartable con un modelo simulado, para probar la app
cd app && npm run check && npm test
```

Para usar `demo` desde un emulador, compilá el perfil `development` (permite http, solo para localhost), corré el
`adb reverse` que imprime y arrancá `npm start` en `app/`.

## Licencia

[MIT](LICENSE).
