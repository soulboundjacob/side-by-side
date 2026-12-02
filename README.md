# Side by Side

A puzzle game for two phones. One phone starts a room, the other joins with a
four-letter code, and each player picks a seat. What one player does shows up
on the other phone in real time.

It's a static site (HTML, CSS and JavaScript modules, no build step), hosted on
GitHub Pages. The two phones sync through Firebase Realtime Database.

## Play

Open the site on two phones, iPhone Safari or Android Chrome. No accounts and no
install. Turn the sound on. The game asks once for motion access, and one round
can use the microphone. Every motion control has an on-screen fallback.

## Firebase setup

The free Spark plan is enough.

1. Create a project in the [Firebase console](https://console.firebase.google.com/).
2. Under **Build → Realtime Database**, create the default database. `us-central1` is the closest location to the US Midwest.
3. Under **Project settings → Your apps**, add a web app and copy its config.
4. Paste the config into `FIREBASE` in `js/config.js`.
5. Deploy the database rules (next section).

With the Firebase CLI, steps 2 to 4 are:

```bash
firebase init database --project <project-id>
firebase apps:create web "Side by Side" --project <project-id>
firebase apps:sdkconfig web <app-id> --project <project-id>
```

The web config is not a secret. The database rules are what protect the data.

## Database rules

The rules are in `database.rules.json`. Deploy them with:

```bash
firebase deploy --only database --project <project-id>
```

What the rules enforce:

- **Rooms only.** Clients can read and write only `rooms/<CODE>`, where the code is four letters from `CDFGHJKMNPRTVWX`. Everything else is closed.
- **No listing.** Reading `rooms/` itself is denied, so nobody can list or browse rooms. You need the code.
- **Creation.** A new room must be created together with its `meta` record.
- **Validation.** Every field has a type and range check, and unknown keys are rejected:
  - `players`: who holds each seat, plus presence.
  - `game`: round, phase, ready flags, hints.
  - `r1`–`r4`: each round's progress.
  - `live`: the high-rate position streams.
  - `ev`: one-off events, such as a hand-off from one phone to the other.

### Data layout

```
rooms/{CODE}
  meta      { created, v }
  players   { ivy|aj: { cid, online, seen } }
  game      { round, phase, at, epoch, ready, hints, t, answers }
  r1 … r4   per-round progress
  live      { ivy|aj: … }   ~20 updates a second while something moves
  ev        { ivy|aj: … }   one-off events
```

Presence uses `.info/connected` with `onDisconnect`. A phone that refreshes or
drops off rejoins its saved room and seat on its own. The game pauses on the
other phone until it's back.

## Deploy

GitHub Pages serves the `main` branch from the repo root.

```bash
tools/deploy.sh "what changed"
```

The script stamps a fresh `?v=` on every script and stylesheet URL, so phones
load the new code instead of a cached copy. Then it commits and pushes. Pages
usually updates within a minute.

## Run locally

Any static server works. Motion sensors need HTTPS or `localhost`.

```bash
python3 -m http.server 4490
```

Then open `http://localhost:4490/?dev=1` in two browser tabs. `?dev=1` keeps
each tab's identity separate, so two tabs act as two phones.
