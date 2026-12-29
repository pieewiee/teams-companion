# Calls, notifications and audio

![Three notification cards: a message with a reply field, a meeting that has started, and an incoming call](images/notifications.png)

## Notifications

Reply to messages and handle incoming calls from desktop notifications. A new card leaves the keyboard in your current app. Click the reply field to type, or the message to open Teams. Cards show initials until the profile picture from Teams is ready. Extra windows suppress duplicate notification sounds.

## Call windows

Start or join calls in a separate window from a chat, a popped-out chat, the calendar or a Teams link. The pre-join screen stays open for you to confirm your settings. Dedicated call windows close after you hang up.

For incoming calls and meeting cards that Teams handles directly, the client leaves the connection in place and shows a preloaded chat window alongside it when available. The chat stays open if you used it during the call. Otherwise it returns to the background. The client avoids loading a fresh Teams session during a call because that can interfere with the microphone. A link from another program never replaces a window with a call, preview, or active share. If no other chat window is ready, a notification asks you to open the link after the call.

## Presence

Teams shows you as away after five minutes without keyboard or mouse input anywhere on the desktop. On the web, Teams only counts activity in its own window by default, so the client turns on its machine activity setting once. If you turn it off in Teams later, your choice stays.

The client takes the input pauses directly from KWin. A video playing in another program does not keep you available. If KWin does not offer these pauses, Chromium's own detection applies, which such a video can hold back.

## Speaker and microphone

Right-click the Teams tray icon to choose **Lautsprecher** (speaker) and **Mikrofon** (microphone). The client remembers the PipeWire device names and moves Teams streams back when those devices reconnect. Choose **Systemstandard** to follow the desktop default again. These choices leave the system defaults and screen-share audio capture alone.

Over KRdp the virtual microphone could wake up silent: others heard nothing and Teams showed no error. The installer adds `~/.config/pipewire/client.conf.d/teams-companion.conf` to prevent this. It takes effect with the next remote desktop connection.

## Rotate to Mute

Raise the headset boom to mute Teams. Lowering it restores the mic only if the app muted it during this call. Joining muted or using the Teams mic controls takes precedence. You can turn this feature off in the tray menu under **Rotate to Mute (Mikrofonarm)**. It is on by default.

The app follows the headset Teams is using during a single active call. PipeWire must report a source mute or zero input volume on every channel, as observed on a Logitech Zone Vibe 100 over Bluetooth. Moving that same input slider to zero also triggers the feature. The detector reads device settings without opening an audio stream. It never changes system volume or microphone settings.

The client leaves the pre-join screen alone. After a device change, a disconnected headset or overlapping calls, it leaves a muted Teams mic muted. Use the Teams button to unmute in those cases. A headset that only cuts its audio internally cannot update the Teams icon through this feature.
