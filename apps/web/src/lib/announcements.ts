// What's new, shown under the bell in the top bar. Newest first; add an entry here to announce
// something. The bell shows a dot until the person opens it after the newest entry's date.
export type Announcement = { id: string; date: string; title: string; body: string; href?: string; cta?: string };

export const ANNOUNCEMENTS: Announcement[] = [
  { id: "2026-12-search", date: "2026-12-12", title: "Search everything with ⌘K", body: "Jump to any page, inbox, conversation, contact, campaign or template from the search box at the top." },
  { id: "2026-12-sidebar", date: "2026-12-12", title: "A new sidebar", body: "Sections on the left, their pages beside them, and your inboxes listed right in Mailbox." },
  { id: "2026-12-iphone", date: "2026-12-01", title: "OpenSES on your iPhone", body: "Read and answer your inboxes from the iPhone app.", href: "/mobile", cta: "Sign in to the app" },
];
