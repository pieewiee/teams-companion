# Office desktop integration

With the Microsoft 365 launcher installed at `~/.local/bin/ms365`, choose **Open in desktop app** for a Word, Excel or PowerPoint file. Teams Companion hands `ms-word:`, `ms-excel:` and `ms-powerpoint:` links to `ms365 open-uri` when they point to an Office file on `https://<tenant>.sharepoint.com`. View requests open read-only in Excel. The launcher declines them for Word and PowerPoint and tells you to use the browser. The Office app handles sign-in and file access. If a page from outside Microsoft is embedded in Teams, Teams Companion asks before it opens the file.

For a direct file link, you can also right-click and select **In Microsoft Word öffnen**, **Excel** or **PowerPoint**. Normal browser links and system file associations stay unchanged. If the launcher is missing, the file URL opens in the browser.
