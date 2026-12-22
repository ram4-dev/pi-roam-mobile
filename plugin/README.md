# Mobile

Connects the Pi Roam app for iOS and Android: it reads and writes sessions from the phone and pushes a notification
when an agent answers or fails.

## What it adds

- **The app's API**, under `/x/ram4.mobile/v1/`: the sessions a person may see, a conversation live, sending, Stop,
  read marks and new sessions. Every request carries a sign-in's bearer token and acts as that person, so Pi's roles
  decide what they see and do.
- **Notifications** through Expo's push service: one as a session gets a new final answer, one as a run fails.
- **Quiet while you are at the computer**: Pi's page tells the server when you use it; a phone that asks for it gets
  nothing for the minute after. Using Pi on a phone doesn't count.

Agents get no tools from it.

## For people

1. Install the app and open it.
2. Enter through Radius; or, at the Pi's own address, in Pi: **Your settings** → **Sign-ins and security** → **Sign in another device**, and scan its QR code.
3. In the app, **Your settings** → **This phone** opens the phone's own settings: what notifies you, a trial
   notification, signing out.

## Rules

- A phone is notified only of sessions its person may read, checked at each send.
- A phone belongs to the sign-in it registered with: ending that sign-in in Pi ends its notifications.
- A notification says only "Un agente respondió" or that one failed: neither the session's name nor its words leave the
  Pi. With the session's id, which opens nothing without access to it, that is all Expo and Google or Apple get. The
  phone's owner may turn on the name and the answer's first words.
- A phone that is off gets what happened in the last 12 hours; older notifications are dropped on the way.
- Answers that arrive while the Pi is off or restarting are not notified.
- Through Radius the app signs in with the person's Radius account; at the Pi's own address, with a device link, which
  needs a host name in **Public address**.

## Configuration

- `EXPO_ACCESS_TOKEN`: needed only if the app's Expo project has "Enhanced Security for Push Notifications" on.
- `PI_MOBILE_PUSH_DELAY_MS`: how long an answer waits before it notifies (5000).
