# Screen sharing

<img src="images/share-menu.png" width="345" align="right" alt="The Teams share menu with a sound switch and previews of one screen and four windows">

The Teams share menu lists your screens and windows with previews. One click starts sharing. If the tiles are missing, the original Teams entry opens a separate picker, which is also used to switch the source during a share.

Sharing records exactly the window or display you choose, including minimized windows and windows with identical titles. This needs Plasma 6.8 or later. On older versions, or if the integration is unavailable or fails, the system picker handles source selection.

## Border and notifications

When you share a window, the red border follows its inside edge. Other windows cover the border wherever they cover the shared window. Sharing an entire display keeps the border at the display edges. Window borders need KWin's stacking constraints (Plasma 6.5 or later) and capture exclusion. If KWin cannot safely position the border, the toolbar remains available.

During a presentation, the client hides its notification cards and requests Do Not Disturb from Plasma. It releases its own request when sharing ends. Plasma exceptions can still apply.

<br clear="both">

## Presenter toolbar

<p align="center"><img src="images/toolbar.png" width="465" alt="The toolbar expanded with microphone, stop, sound and pin controls, and collapsed with a stop button"></p>

The expanded toolbar adds a sound switch and a small menu to the Teams controls. Their labels follow the Teams language.

- **Sound** toggles the selected sound source without restarting the presentation. A slash means it is off.

The arrow next to it opens the menu.

- **Share a different window or screen** switches between a screen and a window while keeping the outgoing video track and audio selection. The last frame stays visible during selection. Cancel to continue with the original source.
- **Show the outgoing picture** adds a small local preview of the outgoing image, before video encoding, to the toolbar.
- **Share sound from** shares one active playback stream or the whole system output. Start playback first to make an application appear. Choosing a source turns its sound on immediately. Muting and unmuting retains the selected stream for the current share. If it disappears, choose another stream.

## Computer sound

**Sound starts muted** unless you turn on **Include sound** above the tiles in the share menu. The client prepares a local loopback stream at the start, so the desktop may show an audio capture indicator. While muted the input is disabled and disconnected, and Teams receives silence. Turning on sound shares the entire system output, including other apps during a window share, unless you select an individual application. A new presentation starts with a fresh selection.

## Remote Desktop

When you share a full screen over KRdp with the toolbar enabled, the client crops 80 logical pixels from the top and 8 from each remaining edge to keep the controls and borders out of the shared image. Window shares retain the full window.
