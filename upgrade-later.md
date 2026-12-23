# upgrade-later: from the version in use to the next one, and back

Start from `origin/integ/features-next` (940cfe1b or newer). The user runs 4184f0d5 and goes to 3671ec12 (`origin/integ/features`) or straight to this one: git merge --ff-only, npm start, on the data folder he has. No npm install. Prove that nothing is lost or changed, in the real app with the stand-in for claude, never with real data.
1. scripts/upgrade/run.js and what it uses: read what they compare, and add what came since 4184f0d5 and writes to the data folder, the token store or the store of the page (git log 4184f0d5..origin/integ/features-next).
2. Run it: 4184f0d5 → this one → 4184f0d5 → this one; the same with 3671ec12 in place of 4184f0d5; and 4184f0d5 → 3671ec12 → this one. With 3,000 sessions, projects, schedules, archived, pinned and named ones, groups, sets, saved prompts, settings, texts not sent, copies of pinned sessions, three windows with open sessions, and once with "Keep sessions running when Switchboard closes" on and sessions that go on.
3. The switch in the middle of use: sessions that work at the quit, killed during its first start at ten moments, started twice, no room on the disk.
4. The first start: how long until the list is there and quiet against the old one with the same data; what does the user see that nobody asked for?
Repair what you can show in this version, the smallest change, each with a test that fails without it, and correct docs/upgrade.md where it is wrong. What cannot be repaired: one sentence that the user understands. The whole suite at the end.
