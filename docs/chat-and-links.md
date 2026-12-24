# Chat and links

- Double-click a chat in the list or select **Pop out chat** (**Chat in neuem Fenster öffnen**) in the chat header or its three-dot menu. These controls also work in the full-size chat window beside an incoming call.
- Move from a chat message to its reactions and actions with a short grace period for small slips near the toolbar.
- Open `msteams:` and `https:` Teams links with `teams-app <link>` and use an existing Microsoft Identity Broker for sign-in.

## Copy and paste links

- Copy a selected URL with Ctrl + C or use **Link kopieren** to copy a clickable page title. **Linkadresse kopieren** copies just the address.
- Paste a URL with Ctrl + V. The editor inserts the URL immediately and adds a title while the link and caret remain in place. Titles come from the clipboard or the default local Edge, Chrome, or Chromium history. An in-page anchor can match the underlying page. The full link target is preserved. If those sources have no title, the client can request it from a public HTTPS page. The address stays visible if no title is available.

## Link titles and privacy

Edge and remote desktop sessions sometimes copy only the URL. If Edge is still saving a new page to its history, Teams Companion checks locally again for a few seconds while the caret remains at the pasted link. A shortened link is updated only if its full target still matches. By default, when you paste a single URL into the chat editor and no local title is available, the client requests the page directly. The website can see the request, including the path, query and your IP address. This happens before you send the message. There is no third-party preview service, authentication, browser cookie, JavaScript execution or cross-host redirect. The lookup skips private network addresses, nonstandard ports and common account or action links. Some signed or private pages may have no usable title.

Use **Ctrl + Shift + V** to paste plain text without a lookup. To disable online lookups entirely, uncheck **Seitentitel beim Einfügen online abrufen** in the Teams tray menu.
