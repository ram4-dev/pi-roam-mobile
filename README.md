# Pi Roam Mobile

Cliente nativo de Pi Roam para iOS y Android, con notificaciones push. Son dos partes:

| Carpeta | Qué es |
| --- | --- |
| `plugin/` | `ram4.mobile`, el plugin que se instala en tu Pi: la API que usa la app y el envío de notificaciones. [Detalle](plugin/README.md) |
| `app/` | La app, en React Native con Expo SDK 58 |

```text
 teléfono ──https + token──▶ tu Pi (plugin ram4.mobile)
     ▲                            │ terminó, falló o te necesita (cifrado)
     └── Apple / Google ◀── Expo ◀┘
```

La app muestra la página de tu Pi, así que tiene lo mismo que el navegador, con tus plugins incluidos. Lo nativo es lo
que una página no puede hacer: iniciar sesión con el QR, guardar el acceso en el Keychain o Keystore, las notificaciones
y abrir la sesión de la que tocás.

No es una app oficial de Pi ni de Earendil.

## Instalar

1. **En tu Pi**, instalá el plugin (paso 1, acá abajo).
2. **En el teléfono Android**, bajá el APK de [Releases](https://github.com/ram4-dev/pi-roam-mobile/releases) y abrilo. Android
   pide permiso para instalar apps de fuera de Play Store.
3. Abrí la app y tocá **Entrar con Radius**, o usá la dirección propia de tu Pi (paso 2).

No hace falta compilar nada: los avisos de esos APK pasan por el Expo y el Firebase de este proyecto, cifrados
para tu teléfono ([qué datos salen](PRIVACY.md)). Para usar tus propias cuentas, o para iPhone, compilala vos (paso 3).

## 1. Instalar el plugin

Funciona con Pi Roam 1.10.0 o posterior. Va en el Pi donde corren tus sesiones, no en el dispositivo que lo mira.

En Pi: **Plugins** → **Add plugin**, con la ruta de este repositorio en la máquina donde corre tu Pi (o su dirección de
git). Después, **Apply**.

## 2. Que el teléfono llegue a tu Pi

Hay dos formas, y la app ofrece las dos al entrar.

| | Radius | Dirección propia (Tailscale) |
| --- | --- | --- |
| Desde cualquier red | Sí, sin nada más en el teléfono | Con Tailscale activado en el teléfono |
| Quién puede ver el tráfico | Radius, y Cloudflare que está delante: el cifrado no es de punta a punta | Nadie en el medio |
| Qué abre tu Pi | Tu cuenta de Radius: usá verificación en dos pasos | Un enlace de un solo uso hecho en tu Pi |

**Radius:** en Pi, **Global** → **Settings** → **Radius**, iniciá sesión y prendé **Remote access**. La app pide un código que
aprobás en el navegador del teléfono, donde Google y GitHub funcionan como siempre. Tu Pi no abre ningún puerto.

La app guarda en el Keychain o Keystore una credencial de Radius que vale para toda la API de tu cuenta, no solo para abrir
tu Pi: Radius no ofrece un permiso más chico. **Cerrar sesión** en la app la anula. Se presenta ante Radius como cliente
de Pi, porque Radius no deja abrir un Pi a ningún otro.

**Tailscale:** con Tailscale en la compu y en el teléfono:

```sh
tailscale serve --bg <puerto de Pi>   # el que imprime `pi-roam`
tailscale serve status                # muestra https://<compu>.<tailnet>.ts.net
```

Agregá ese nombre, sin `https://`, en Pi: **Global** → **Settings** → **Public address**.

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
Todavía no se probó en un iPhone, y los avisos ahí no traen detalle: falta la extensión que los descifra.

## 4. Entrar

Con Radius, tocá **Entrar con Radius**. Con Tailscale, abrí en Pi **Your settings** → **Sign-ins and security** →
**Sign in another device** y escaneá el código. Después probá las notificaciones en **Tu configuración** → **Este teléfono** → **Ajustes del teléfono**.

## Desarrollo

```sh
npm install --ignore-scripts
npm run check && npm test     # el plugin, contra un Pi real temporal y un Expo simulado
npm run demo                  # un Pi descartable con un modelo simulado, para probar la app
cd app && npm run check && npm test
npm run test:seal             # Seal.kt abre lo que cifra plugin/seal.ts; pide java y kotlinc
```

GitHub Actions corre todo esto, menos `demo`, en cada PR y en `main`.

Para usar `demo` desde un emulador, compilá el perfil `development` (permite http, solo para localhost), corré el
`adb reverse` que imprime y arrancá `npm start` en `app/`.

## Qué dice un aviso

Arriba, si el agente **terminó**, **falló** o **necesita tu respuesta**; de título, el proyecto o captain y la sesión; y
después lo que te pide o el comienzo de su respuesta. Lo que un captain le encarga a su tripulación no te avisa: te avisa
el captain.

## Privacidad

Qué datos salen de tu Pi y por dónde pasan: [PRIVACY.md](PRIVACY.md).

## Licencia

[MIT](LICENSE).
