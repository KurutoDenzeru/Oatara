# How Oatara works

Oatara listens to your meetings and turns talk into notes.
Everything stays on your machine.
No bot joins your call. No sound uploads anywhere.

## The big picture

```mermaid
flowchart LR
    mic["Your microphone"] --> ears["Ears<br/>sound capture"]
    app["Meeting app sound"] --> ears
    ears --> live["Safe sound file<br/>while you talk"]
    ears --> words["Word writer<br/>on this device"]
    live --> seal["Sealed archive<br/>after you stop"]
    seal --> words
    words --> names["Speaker names"]
    names --> notes["Your notes"]
    cam["Screen snapshots"] --> notes
    notes --> library["Meeting library"]
    chat["Chatbox"] --> library
```

Two sound sources flow in. Your voice stays apart from every other voice.
The word writer runs on this device. Notes land in one library.

## A recording's journey

```mermaid
flowchart TD
    start["Press record"] --> save["Sound saves as it arrives"]
    save --> live2["Words appear live"]
    live2 --> stop["Press stop and save"]
    stop --> check["Sound sealed and checked"]
    check --> clean["Words cleaned<br/>with your dictionary"]
    clean --> sort["Names sorted"]
    sort --> write["Notes written"]
    write --> open["Meeting page opens"]
```

Capture opens at 48 kHz. Each stream resamples to 16 kHz for the archive and words.
While you talk, sound saves as FLAC frames on disk.
A crash costs at most the unfinished tail frame. Recovery rebuilds the stream.
After you stop, each stem seals into a checked FLAC archive.
Legacy WAV folders convert in place when you open the library.
Live words come from in-memory buffers during the meeting.

## Who said what

```mermaid
flowchart LR
    you["Your stream"] --> labels["Speaker labels"]
    them["Their stream"] --> labels
    voice["Voice memory"] --> labels
    teach["Names you teach:<br/>introductions, platform names, renames"] --> labels
```

Your stream and their stream never mix during naming.
Voice memory recognizes people you enrolled before.
Names you teach always win over automatic guesses.
Unknown people keep simple labels like Speaker 1 and Speaker 2.

## Where things stay

```mermaid
flowchart TD
    db["One database file<br/>notes, words, chat, settings links"] --> disk["Your app data folder"]
    sound["One folder per meeting<br/>FLAC sound files"] --> disk
    models["Downloaded word models"] --> disk
    settings["One settings file"] --> disk
```

On macOS the folder is `~/Library/Application Support/com.oatara.app`.
Windows and Linux use the same layout in their app data folders.
You can back up the folder by hand, or use in-app backup with a passphrase.

## Privacy in plain words

- No bot joins your meeting, ever.
- Sound stays on this machine from start to finish.
- Words are written on this device.
- Notes use a tool you pick: an agent on this machine, or a local model.
- Only text you send to a cloud agent ever leaves this machine.
- Update checks and model downloads use the internet only when you ask.

## Parts for contributors

| Plain name           | Code home                  |
| -------------------- | -------------------------- |
| Shell and windows    | `main.go`, `internal/app/` |
| Ears and sound files | `internal/audio/`          |
| Per-system hooks     | `internal/osintegrate/`    |
| Library keeping      | `internal/store/`          |
| The screen you see   | `frontend/src/`            |
