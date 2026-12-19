// The help articles that ship with Regidesk. They are added once, when the platform has none; after that the
// team edits them in Platform admin › Support › Help articles. Use the real button and tab names.
// Body: plain text, a blank line starts a new paragraph, "- " starts a bullet.
export const HELP_SEED = [
  {
    key: 'signin', cat: 'Getting started', title: 'Sign in with your WhatsApp code',
    body: 'Where to find it: your unit’s Regidesk address, then Sign in.\n\n- Type your 10-digit mobile number and tap Send code on WhatsApp.\n- A 6-digit code comes on WhatsApp. Type it in.\n- You stay signed in on this phone. Use Sign out at the top when you are done on a shared computer.\n\nNo code? Check the number is the one your unit added for you. If your unit has not added you yet, tap Ask for access on the same page; your Super Admin approves it under People.',
    keywords: 'login, log in, otp, code not coming, password, sign in',
  },
  {
    key: 'google', cat: 'Getting started', title: 'Sign in with Google next time',
    body: 'Where to find it: My account, at the top of the screen.\n\n- Sign in once with your WhatsApp code.\n- Open My account and tap Link Google account.\n- Next time, tap Continue with Google on the sign-in page.\n\nGoogle never adds anyone to a unit: only people your unit has added can link it.',
    keywords: 'gmail, google login, continue with google, link google',
  },
  {
    key: 'book', cat: 'Guest rooms', title: 'Ask for a guest room for your guest',
    body: 'Where to find it: the Ask for a room tab (Book a room for the CO, 2IC and Super Admin).\n\n- Choose the arrival and departure dates, and the times if you know them.\n- Tap Check which rooms are free. Pick a room, or Any room and the approver picks one.\n- Fill in the guest’s rank, name, unit and 10-digit mobile, and how many guests.\n- Tap Send request. It waits in Approvals until it is approved or declined.\n\nYou see it under My bookings. The guest gets the confirmation on WhatsApp once it is approved, if your unit has that turned on.',
    keywords: 'book room, guest room, request room, reserve, accommodation, stay',
  },
  {
    key: 'approve', cat: 'Guest rooms', title: 'Approve or decline a room request',
    body: 'Where to find it: the Approvals tab (it shows how many are waiting).\n\n- Each request shows the guest, the dates and the room asked for.\n- Tap Approve to give the room, or Decline and write why. The officer who asked sees the reason.\n\nA room kept for the CO shows “Reserve room: for the CO”.',
    keywords: 'approval, approve, decline, reject, pending, waiting requests',
  },
  {
    key: 'move', cat: 'Guest rooms', title: 'Move a booking to another room',
    body: 'Where to find it: the Calendar tab. Tap the booking.\n\n- In the booking, tap Move to another room.\n- Regidesk shows the rooms free for those nights. Pick one.\n- If the new room has a time clash, you can still Move with the time clash; the room is then marked as overlapping until it is sorted.\n\nTo change the dates instead, tap Change dates or details. Every change is kept under History, where it can be undone.',
    keywords: 'shift room, change room, swap room, transfer, split stay, wrong room',
  },
  {
    key: 'people', cat: 'People', title: 'Add an officer or mess staff and give a role',
    body: 'Where to find it: the People tab (CO, 2IC and Super Admin).\n\n- Tap Add a person.\n- Type the rank, name and 10-digit WhatsApp number.\n- Choose the role: Officer, Mess staff, View only, a band role or PRI clerk.\n- Save. They can now sign in with a WhatsApp code.\n\nOnly the Super Admin can give or take the CO, 2IC and Super Admin roles. People who asked for access wait at the top of People: approve or refuse them there.',
    keywords: 'add user, new officer, mess staff, role, access, permission, remove person',
  },
  {
    key: 'modules', cat: 'Settings', title: 'Turn Guest rooms or the bands on or off',
    body: 'Where to find it: the Settings tab, under Modules (CO, 2IC and Super Admin).\n\n- Turn on what your unit uses. People in the unit only see the modules that are on.\n- A module shown greyed out has not been allowed for your unit by Regidesk yet. Ask us here in Help.',
    keywords: 'module, jazz band, pipe band, guest rooms off, greyed out, not available',
  },
  {
    key: 'address', cat: 'Settings', title: 'Use your unit’s own web address',
    body: 'Where to find it: the Settings tab, under Add an address.\n\n- Type the address you own, for example booking.yourunit.in, and tap Add.\n- Add the two records it shows where your domain is registered. Tap a value to copy it.\n- Tap Check now. It can take some hours for the records to be seen.\n- Once it is checked, tap Make it the main address.\n\nYour regidesk address keeps working too.',
    keywords: 'domain, own domain, custom domain, dns, cname, txt, website address, url',
  },
  {
    key: 'messbills', cat: 'Mess bills', title: 'Make the monthly mess bills and send them on WhatsApp',
    body: 'Where to find it: the Mess bills tab (mess staff and approvers).\n\n- Choose the month and tap Generate bills (it shows the month, for example Generate Dec bills).\n- Open a bill to check days in, messing, extras and subscriptions, and change what is needed.\n- Tap Send on WhatsApp. It opens WhatsApp on your phone with the bill ready to send.\n- Tap Download Excel for the whole month in one sheet.\n\nThe daily messing and subscriptions are set once in Settings.',
    keywords: 'mess bill, monthly bill, officers bill, whatsapp bill, excel, messing, extras',
  },
  {
    key: 'invites', cat: 'Invitations', title: 'Invite guests to a mess function',
    body: 'Where to find it: the Invitations tab.\n\n- Tap + New invitation. Fill in what, when, where and the dress, and a reply-by date.\n- Add guests: one at a time, or paste a list of names and mobile numbers.\n- Tap Send on WhatsApp next to each guest. They get their own link to reply Coming or Not coming.\n\nReplies and the headcount show on the invitation as they come in.',
    keywords: 'invite, invitation, dinner, raising day, function, rsvp, guest list',
  },
];
