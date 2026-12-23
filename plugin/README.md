# Mobile

Connects the Pi Roam app for iOS and Android: it reads and writes sessions from the phone and pushes a notification
when an agent answers or fails.

## What it adds

- **The app's API**, under `/x/ram4.mobile/v1/`: the sessions a person may see, a conversation live, sending, Stop,
  read marks and new sessions. Every request carries a sign-in's bearer token and acts as that person, so Pi's roles
  decide what they see and do.
- **Notifications** through Expo's push service: one as a session gets a new final answer, one as a run fails.
  Each says whether the agent finished, failed or needs the person, the project or captain and the session, and what it
  asks or answers.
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
- What a notification says is sealed for the phone with a key only that phone has (`seal.ts`); Expo, Google and whoever
  publishes the app see that something happened, not what or where. A phone without a key (an app before 0.5, an iPhone
  for now), or with the details off, hears only "Un agente respondió" or that one stopped, with the session's id, which
  opens nothing without access to it.
- Its words are the answer's own, chosen by rules (`digest.ts`); no model reads them.
- A captain's crew is not notified of when the captain asked: the captain tells its person.
- A phone that is off gets what happened in the last 12 hours; older notifications are dropped on the way.
- A send that Expo did not take (no network, 408, 425, 429, 5xx, or a phone over its rate) is tried again after 30
  seconds, then twice as long each time, up to every 30 minutes, and never before a `Retry-After` it gave, of which at
  most an hour is heeded: it holds new notifications too. It ends 12 hours after what it tells of. What Expo refuses for
  good is not tried again.
- Each try starts over: the phone still registered, its sign-in, its person's access to the session, what the phone asks
  for and the quiet at a computer, all as they are then. The words are read again too, so a late notification says the
  session's newest answer. A late failure (one that waited for a retry, a start or Expo) is dropped if the session has
  moved on from it.
- When a connection breaks after the message left, or Expo's answer has no ticket for it, Expo may have taken it. It is
  sent three times in all at most: again after 2 minutes, then after an hour, which outlives an outage of about that
  long; sooner if Expo takes another notification meanwhile. So one may come twice rather than not at all. The same goes
  for one under way as the Pi stops.
- What happened while the Pi or the plugin was off is told at the next start, up to 12 hours back. The plugin's first
  start, or the first of a version that does this, tells nothing from before it.
- More than three late notifications for one phone at once (after a start, or once Expo is back, those that came
  meanwhile included) come as a single one:
  "Hubo novedades en varias sesiones". It opens the app, not a session.
- For this the Pi keeps, per session, the times of the last answer and failure seen, and per notification to send, the
  session's and conversation's ids, whether it answered or failed and why (a code), when, and for each phone left its
  token, its next try and how many sends Expo may have taken. No name, no text. What Expo says goes to the Pi's log
  without the tokens it quotes.
- The trial notification is sent once and answers with the error.
- Through Radius the app signs in with the person's Radius account; at the Pi's own address, with a device link, which
  needs a host name in **Public address**.

## Configuration

- `EXPO_ACCESS_TOKEN`: needed only if the app's Expo project has "Enhanced Security for Push Notifications" on.
- `PI_MOBILE_PUSH_DELAY_MS`: how long an answer waits before it notifies (5000). After a start nothing is sent for five
  times that, so that whoever is at a computer is known to be.
- `PI_MOBILE_PUSH_RETRY_MS`: how long the first retry waits (30000); the waits of a send in doubt are 4 and 120 times it.
