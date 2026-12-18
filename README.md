# LGCC Redesign (Proposal)

This is a lightweight, static site proposal for Lebanon Golf & Country Club.

## Quick start (local)
Open `index.html` in a browser, or run a tiny server:

```bash
python -m http.server 8000
```

Then visit http://localhost:8000

## Deploy options
### GitHub Pages
- Create a repo
- Upload these files to the repo root
- Settings → Pages → Deploy from branch → `main` / root

### Netlify
- Drag & drop the folder in Netlify “Deploy manually”
- Or connect GitHub repo

### Vercel
- Import the repo as a static site

## Before launch
Replace placeholder values in `index.html`:
- Phone
- Address
- Facebook URL
- Menu link / hours
Replace images in `/assets`:
- hero.jpg
- course-1.jpg
- dining-1.jpg
- og-image.jpg
- favicon.png

## LGCC interface design standard (approved December 2026)
- Design mobile-first before implementing; match approved visual concepts in the actual HTML.
- Dark charcoal administration, light member website, LGCC green accents, consistent outline icons and rounded cards.
- Compact department headers, obvious back navigation, no redundant banners.
- Full-width mobile search fields, comfortable touch targets, consistent spacing and clear empty states.
- One-tap highlighted status controls with immediate saves; use forms only for genuine data entry.
- Keep homepage calendar visible with minimal scrolling; preserve seasonal clubhouse photo framing.
- Verify mobile Safari and desktop layouts before calling a screen complete; distinguish mockups from tested deployments.

- Use dedicated full-page views for substantial data entry and editing (events, menus, notices, membership forms); reserve dialogs for quick confirmations and simple selections. Avoid automatic keyboard focus and unnecessary autofill.

## Mandatory interaction policy — supersedes earlier dialog guidance
Popups are exclusively for read-only notifications with dismissal only. Never use modal dialogs, browser confirm prompts, or popups for data entry, editing, selections, approvals, or confirmations. Use dedicated full-page views or inline controls instead. Apply this to all future website and app development. Existing interactive notification composers and confirmation dialogs must be migrated to this policy.

## Interaction policy clarification (latest, supersedes prior popup rules)
Popups may display notifications and simple checkbox-only inputs, with action/dismiss buttons. Never put text entry, textareas, search fields, password fields, numeric entry, or keyboard-dependent inputs in popups. Use dedicated pages for these. Keep checkbox dialogs compact and avoid automatic keyboard activation. Applies to all website and app development.


## Development preview handoff

Use the `lgcc-preview` branch, the [Cloudflare preview](https://lgcc-preview.pages.dev), and the LGCC-Member Supabase project (`tyulvbgkxnhqqljpwhjk`). Keep production and Par3-Golf separate. The preview reads the same account, calendar and operational tables from both member and staff screens. The latest interaction policy also permits simple confirmation popups without keyboard input.

Signed-in members open **My Account** using the profile icon on the member homepage hero. The member header shows **Admin** for staff and Board accounts or **Log Out** for other members. The admin header’s **Member Website** link returns to the signed-in member homepage.

### Golf operations and member LGA

- Member Golf supports individual sign-in with walking, club cart or personal cart, shows the active round for the club's Central date, and keeps finished rounds in today's history. The database blocks a duplicate active round and rejects member sign-in when the course is closed or delayed.
- Pro Shop staff can access the golf roster by name and batch sign in up to five members and attach riders to a driver's cart. The daily view counts each physical club or personal cart once and keeps it counted while any signed-in rider remains. Older records without a cart ID appear separately. Finished rounds are available through the history checkbox.
- Guests supports sending a request for a group of three to five, including its host, and reading the Pro Shop decision and note. Staff review only updates a request if it is still pending. Group membership changes, guest check-in and push notifications are pending.
- Member LGA reads published notices and upcoming scheduled events from the existing administration tables.
- Course and weather notification text entry now opens in a full-page editor inside Pro Shop.

The golf operations and Pro Shop roster SQL under `supabase/migrations` was applied to LGCC-Member using Supabase migration history. JavaScript syntax checks, cart calculations and rollback-only member/staff database tests passed. Run the browser acceptance check with a linked active member and a separate Pro Shop account. Check sign-in, checkout, one cart with two riders, guest request and decision, LGA visibility and back navigation on iPhone Safari.

Remaining work includes member-managed playing groups and late joins, automatic course-close checkout, scorekeeping, restaurant pickup orders, calendar registration, staff onboarding, the installable member app and push notifications. Member account activity still uses placeholders for outside data.

### Restaurant pickup

- Dining keeps published menu and specials visible. Active linked members can add available, priced menu items while the restaurant status is Open under its manual setting or weekly schedule, review a separate order page, and track their orders under My orders. Daily specials remain informational unless added as orderable menu items.
- Administration → Restaurant → Pickup Orders shows the active queue and completed orders. Restaurant staff can move orders from Placed → Preparing → Ready for pickup → Picked up, or cancel them with an inline confirmation. The active queue checks for updates every 15 seconds while visible and offers manual refresh.
- Supabase validates availability, current prices, membership and restaurant status, records immutable item and member-number snapshots, and rejects stale updates. An order submission can be retried with the same request ID without creating a duplicate. Staff use the member number to post charges through their existing workflow. No payment processor or POS integration is connected.
- Rollback-only LGCC database tests verified pricing, retry protection, order privacy, staff transitions and closed-restaurant rejection. Browser acceptance needs a published and available menu item, an active linked member and Restaurant staff. Place an order on iPhone, advance it in Pickup Orders, and confirm Ready for pickup in My orders after refreshing.

Restaurant pickup ordering supersedes the pending item in the previous handoff. Next work includes guest group management, scorekeeping, calendar registration and push notifications.

### Club calendar registration

- The preview weekly and monthly calendars use the shared Supabase calendar, with clearly marked samples when no real events are loaded. Published events open a dedicated details page. Monthly calendar back navigation preserves the month and selected day.
- Calendar and departmental event editors configure individual registration, Central-time registration dates, optional capacity, waitlist and member cancellation. Event editors can review their registration rosters. Team and captain registration are available for team events.
- Active linked members register themselves. The database checks eligibility, visibility, event status, dates and capacity, serializes competing registrations per event, and promotes the earliest eligible waitlisted member when a cancellation frees a place. Fees are paid outside the app.
- Syntax and Central-time conversion checks passed. Rollback-only database tests verified signup, capacity, duplicate retries, future windows, member privacy, roster permissions and waitlist promotion. Preview acceptance needs a published event and active linked member accounts.

### Member golf scorecards

Golf → Scorecards & Golf History opens the member-owned scorecard history. Completing golf sign-in also offers Keep score. A member can set up a 9- or 18-hole card for up to five named players. These are scorecard entries, so they do not create check-ins, guest approvals, or history records for the other players.

The entry screen uses LGCC's actual pars, 4–3–4–3–5–5–4–4–4 played twice. The active hole starts at par for each player with a blank score. Adjust with plus/minus, and use Previous or Next to save and navigate. The read-only grid shows OUT, IN and total, with circles and squares for scores relative to par. Drafts reopen on the last saved hole. Verify round reviews the card before submission. Early submission requires scores for every player on each played hole. Submitted cards are locked, and Continue playing opens a linked nine-hole card on Hole 1.

The LGCC-Member migrations enforce member ownership, score validation and revision checks. Rollback-only database tests verified saving, privacy, submission locking and linked extra holes. JavaScript checks verified pars and completion rules. Signed-in iPhone acceptance still needs a linked member account.

Member golf scorecards use the approved forest-green, cream and gold style, with the course photograph, serif headings and a compact hole selector. The OUT and IN tables scroll horizontally beneath an opaque, fixed player-name column. Choosing a completed card from Golf History shows the member's personal score and relative-to-par total. Draft and review pages still show the whole group. A JavaScript interaction check covered setup, par and stroke buttons, saving while changing holes, review, submission and extra holes.

### Member Activity and Club Information

My Account and Club Information link to a dedicated Member Activity page. Active linked members can expand their latest 25 pickup orders to see item quantities, order totals and current status. The page queries the signed-in person's orders under the existing Supabase policies. The separate Restaurant Purchases and Membership Dues sections indicate that posted transactions will appear once the source records are connected. Club Information also links to the shared calendar and account.

### iPhone Home Screen launchers

| App | Preview entry point |
|---|---|
| LGCC Member | [Member home](https://lgcc-preview.pages.dev/) |
| LGCC Pro Shop | [Pro Shop](https://lgcc-preview.pages.dev/admin.html?department=pro_shop) |
| LGCC Restaurant | [Restaurant](https://lgcc-preview.pages.dev/admin.html?department=restaurant) |
| LGCC Board | [Board](https://lgcc-preview.pages.dev/admin.html?department=board) |

Open the appropriate URL in Safari, then choose Share → Add to Home Screen → Open as Web App → Add. Each launcher has its own manifest identity and opens the requested dashboard directly. The applications use the existing LGCC-Member authentication and role checks. They require a connection, and have no service worker or offline cache for member or staff data. Native store builds and push notifications are pending.

### Native iPhone member app

The `native/` directory contains the Expo React Native App Store project. The website and iPhone app use the same existing LGCC-Member project and member identity. Native sign-in requires an active linked membership before showing account data, facility status, or calendar entries. The session is stored in the iOS Keychain. Facility status and calendar read the same tables and restaurant-hours view as the website. The app refreshes when it returns to the foreground and on pull-to-refresh.

Run `npm ci` from `native/` to install pinned dependencies and `npm run export:ios` to verify the iOS JavaScript bundle. A signed TestFlight build and App Store distribution require an Apple development build and signing. The current bundle ID, `com.lebanongolfcountryclub.member`, is provisional until it is registered in the club's Apple developer account. This change creates no store listing and starts no paid hosting service.

Native guest requests, individual event registration, LGA notices and Member Activity use the shared website data. Automatic push notifications remain pending.

The native Golf page now uses the shared golf check-ins and scorecard tables. A linked member can select walking or a cart, sign in, check out, open Golf history, and resume a saved website scorecard on the last saved hole. The app and website import the same course pars, default score logic and completion rules. The native screen supports one-hole entry, review, submission, and starting a linked nine-hole extra card. Live scores still follow the existing scorekeeper ownership rules.

The native Dining page uses the same published menu, daily specials, restaurant hours and pickup API as the website. Active linked members can review a cart, place an order using their linked member number, and view or refresh their own pickup history. The app stores an unconfirmed request in the iOS Keychain and retries it with the same request ID. Restaurant staff handle the order from the existing web queue. JavaScript checks, the iOS bundle and rollback-only Supabase pickup tests passed.

Native Guests supports sending 3–5 player guest requests and reading Pro Shop decisions. Native Calendar and LGA open event details and support individual registration, waitlisting and cancellation through the same RPC as the website. Native Member Activity shows the member's pickup order history and the two pending external data integrations.

Approved guest groups can be managed by the host on the website and native app. Removing a guest or updating the member count applies immediately. Adding any new guest sends the proposed lineup to Pro Shop while the approved lineup remains visible. Hosts can withdraw proposals. Pro Shop can approve or decline changes and sees upcoming groups with fewer than three players at the top of Guest Requests. Group revisions protect against stale edits. This updates the guest request roster without creating on-course check-ins.

The private member Notifications inbox is shared by the native app and website. It records guest request and group-change decisions, pickup-ready or cancelled orders, and waitlist promotions. Members can mark individual or all messages read. Supabase creates each notification with its source update and limits reads to the recipient. Notifications are in-app only at this stage.

Staff can create a login from Administration, confirm the email, sign in and submit a department access request. System Settings gives super administrators a review queue. Approval creates or reuses the verified staff profile and grants the standard staff role for the requested department through the existing audited permissions function. Board and elevated permissions continue through the existing permissions editor. Rollback-only tests verified email confirmation, duplicate requests, review permissions and department isolation.

Team events use captain registration and a private join code. Members use their own linked accounts to join, and the captain submits the roster after it meets the configured team size. Team capacity counts submitted teams. Finalized teams can be waitlisted and promoted in order on cancellation, with a private message sent to every promoted teammate. Staff can create or edit this format in the event editor and see the team roster there. Events with active entries cannot switch between individual and team registration. Native and website use the same team records.

### Automatic course opening and checkout

The existing minute scheduler now keeps Pro Shop manual closures in force until staff reopen the course. It restores saved physical hole closures after an overnight or weather closure and defers status changes while a weather delay is active. Monday opening is 2:00 PM Central, and Tuesday–Sunday opening is 7:30 AM Central. Sunset plus 30 minutes closes open courses and ends active check-ins, while leaving their history intact. The next run also clears any previous-day check-ins left by a missed cutoff. Rollback-only tests verified the Monday opening, exact cutoff, manual override and delay precedence.

### Preview test data and playing groups

System Settings → Preview Test Data creates a labeled sandbox batch with a test menu item, individual event, captain event and synthetic golfers. Staff can start a test playing group while the course is open and copy its join code from that page. Test pickup orders are flagged for staff and the server rejects carts mixing preview items with real items. Delete all preview test data requires explicit confirmation of the current batch and clears its linked event registrations, teams, test orders, notifications and golf check-ins. The cleanup uses batch IDs and retains unrelated accounts and operational records. The page is shown on the LGCC preview only outside local development.

On the website and native app, a checked-in member can start a playing group. Members with the code can join an active group on the same club date and choose walking, a new cart, or an available seat on an existing cart. Sharing a seat preserves the cart ID. The host can add today's approved guests as walkers or share an open seat in the host cart. Groups cap at five active players and shared carts cap at two occupants. Guests appear on the staff golf list and use the same checkout and nightly close handling.

Native account setup now covers creating a login, requesting password recovery, and submitting a membership claim to the existing club-office queue. The Supabase email confirmation and password-reset links open the shared preview website; members return to the app to sign in after completing the email step. Native request handling passed local checks. Delivery and link handoff still need an end-to-end iPhone test.

Staff can open a dedicated registration roster from the event editor, search members and teams, check in registered players, undo a check-in, and cancel an individual or team entry before the event starts. Staff cancellation clears attendance and promotes the next eligible waitlisted entry when a spot opens. Attendance is protected by event staff permissions and removed when its test event is deleted.

### Member and staff access

In Membership, select a household and use **Edit access** on a person, or set access when adding a household member. Membership type applies to the household. Admin boxes apply to that person and can only be changed by a Super Admin. Social rounds are arranged through the Pro Shop. Dining Membership excludes member golf check-in.

Super Admins can create department-only usernames for employees who do not have a membership in **System Settings → Shared staff logins**. Shared accounts can be created for Pro Shop, Restaurant, Pool, or LGA, and sign in through the normal admin page.

### Primary member entry and account setup

In **Administration → Membership**, choose **Add primary member** to create the member and their household in one step. The household takes the primary member’s last name. The form records contact details, one membership type and individual admin access. The member number is treated as text and the username is reserved as soon as the record is created.

**Import primary members CSV** offers a template with member number, first name, last name, email, cell phone and membership type. Keep leading zeros in member numbers. Review each member’s access checkboxes before importing. A batch can contain up to 250 primary members and rolls back if any row cannot be saved.

**Member setup emails** sends invitations directly using the pending setup list, a CSV, or a single member number. Use the replacement option to send a new link for a member with a current invitation. Each link is valid for seven days and works once. It shows the reserved username, lets the member choose a password, and returns them to sign-in.

The `member-setup-email` Edge Function requires `RESEND_API_KEY` and `LGCC_SETUP_FROM` in the LGCC-Member Edge Function secrets. Use an address on a domain verified for sending with Resend. The admin screen enables sending when both secrets are present. An accepted email means the provider accepted the send request. The pending list retains failed attempts, and retries within the provider’s idempotency window reuse the same link and delivery ID.

### Restaurant menu import

Administration → Restaurant → Menu Management → Import menu CSV offers a template containing name, category, price and optional description. Use an existing category and a decimal price. The preview keeps exact matches and flags duplicate names, unknown categories and conflicting existing prices or descriptions. New items are added unpublished, so staff review and publish them through Menu Management. Both import tests used rollback-only records.

Pro Shop → Currently on Course opens the active check-ins for the current club date. It groups players with a playing-group ID, includes checked-in guests, shows physical cart totals, and updates every 15 seconds while the roster is visible and idle. Daily Golf Sign-in still provides date selection and finished-round history.

### First LGCC TestFlight build

Codemagic has two manually started workflows on the development branch. **LGCC iPhone signed archive** builds a signed IPA for inspection. **LGCC iPhone TestFlight upload** builds and uploads to App Store Connect after its credentials are configured. The upload workflow leaves beta review and App Store submission disabled.

1. Create or confirm the LGCC Member App Store Connect record using the registered bundle ID. The current project expects `com.lebanongolfcountryclub.member`. If Apple already has a different LGCC identifier, update both Expo and Codemagic before signing.
2. In a separate LGCC Codemagic app, select the `lgcc-preview` branch and configure matching App Store signing files. For upload, configure the `lgcc_app_store_credentials` group with `APP_STORE_CONNECT_PRIVATE_KEY`, `APP_STORE_CONNECT_KEY_IDENTIFIER`, and `APP_STORE_CONNECT_ISSUER_ID`. Keep credentials in Codemagic, outside the repository.
3. Start the TestFlight upload workflow when ready. After Apple processes the build, choose the internal tester group in App Store Connect. This build uses the LGCC preview backend and its removable test data.

The workflow pins the Expo 56 native template, uses the generated `LGCCMember` scheme, and assigns the Codemagic project build number. Set `LGCC_IOS_BUILD_NUMBER` in Codemagic if Apple already has a higher build for this app version. For a build smoke test on the iPhone, start with login, verify the linked member profile, then open Golf, Dining, Calendar and Notifications. Check signup/recovery email handoff and use the preview test data for orders and registrations.

Codemagic configuration follows [App Store Connect publishing](https://docs.codemagic.io/yaml-publishing/app-store-connect/) and its [React Native signing documentation](https://docs.codemagic.io/yaml-basic-configuration/building-a-react-native-app/).

### Public website and member portal

The LGCC development preview root serves the public club homepage. It uses the
existing seasonal clubhouse artwork and contains club, dining and visitor
information. Explore Membership opens /membership for Full, Social, and Dining
options. Member Login opens /members and the existing account flow.
The root forwards Supabase email callbacks to /members so previously issued
links and native redirect settings continue to work. The public page has no
Supabase client or member data. Add club and LGA social links once their official
account URLs are confirmed. Restaurant menu and hours link to Sammy’s official
location page.

### Content cards

Use cards for distinct content sections across the public site, member portal,
and administration. Reuse `lgcc-cards.css` for the shared card shape and border.
Use deep green for card headings, accents, and primary actions. Keep the member interface light and administration dark. Use grids that stack
on narrow screens and keep related content and actions within the same card. Keep hero images in their own layout, outside the card system.

### Golf group sign-in and shared scoring

Use Golf or Pro Shop → Currently on Course → Sign in players to check in a
solo player or group in one save. Each row records its travel mode or the
specific cart it shares. Add only approved guests for the group's host and
play date. Scorekeepers can select players from the check-in roster. Signed-in
members receive a notification linking to their own read-only scorecard.

### Member homepage shortcuts

The member homepage has four shortcuts: Play Golf / Sign In, Order Food,
Private Groups, and Bylaws & Rules. Guest registration is available in Golf
and LGA events appear in the shared Club Calendar with purple markers. Private group owners add or
remove members by name. Members can belong to multiple groups and leave any
group they do not own. The Bylaws & Rules screen opens separate, mobile-readable Bylaws and Handbook
pages. The source is the club-supplied handbook PDF. Its four blank print pages
are omitted, and the bylaws contents use section navigation in place of print
page numbers. Document content stays in the private LGCC database.

### Gmail delivery for member setup

The LGCC preview uses a dedicated web deployment of
`integrations/google-apps-script/lgcc-membership-mail.gs`, owned by the club's
Golf Event Results mailbox. Keep its existing golf-results deployment separate.
In the LGCC Supabase Vault, `lgcc_member_setup_gmail_url` holds the membership
script's published `/exec` URL. The Edge Function generates and stores a
private signing key in Vault. Only the service role can access that key.

Fetch the public modulus from the Edge Function's `?gmail=public-key` endpoint
and place it in the script property `LGCC_GMAIL_PUBLIC_MODULUS`. The Google
script verifies the signature and expiration of each request before using
MailApp. Publishing a new script version with the same access and scopes
preserves the existing deployment URL and mailing authorization.

The script caps attempts at 100 per rolling 24 hours and checks Google's
remaining recipient quota before each send. Membership Admin stops the batch
when the quota is reached. Run the pending list after the reset to continue.
Accepted invitations are skipped. Start with one selected member before using
the bulk action. If Apps Script cannot confirm an attempt, check the sending
mailbox before reissuing the invitation.

### Importing the primary member roster

In Membership Administration, choose **Import primary members**, then upload
the club's Excel (.xlsx) or CSV roster. Excel reads the first worksheet. Use
column headers for Member Name (or First Name and Last Name), Member Number,
Email, and optionally Phone and Membership Type. Use text for member numbers
with leading zeros. The import reads the file in the browser.

Existing member numbers are listed as skipped and keep their current access.
Review the editable contact fields and choose Full, Social, or Dining for
each new member. If the roster has no membership type, set the exceptions first
and use **Set blank membership types to Full** to finish the rest. Super Admins can set department permissions in the same
review. Import commits up to 500 records in one transaction. Member setup
invitations are sent separately from the setup email page.

### Changing membership status

In the Membership directory, use pause or play to deactivate or reactivate a
membership. Pause keeps the membership number. The trash icon deletes a single
membership. Use the card checkboxes and **Delete selected** for several.
Deleting releases the number, disables household access, and cancels old setup
links. Historical records remain available to features that reference them.

A new membership can reuse the deleted number. The same email can complete
setup again through a new verified link. Department and admin permissions for
the new record must be assigned separately.

The membership cards show setup status for office staff. **Password set**
means the primary login completed the one-time link flow. **Existing login**
means a login was already linked through a different flow. The directory loads
the latest status each time it opens.

On Membership details, edits to the household name, type, and active status
save when changed. The roster sits below Active membership. Expand **New
household member** to add a person and select **Save household member**.

Numeric member numbers shorter than four digits are padded with leading zeros
when entered or imported as primary members. Issued usernames stay the same
when membership numbers are standardized or setup invitations are reissued.

The **Household Members** card under My Account shows the current household.
The primary member on an active membership can add a spouse, dependent, or
other family member. These records have no separate sign-in or permissions.
Additions appear under **Member Profile Changes** for the club office.

### Pool staffing and status

Open **Pool Admin** to create individual Pool Staff logins using email and
password. Give each employee their sign-in details directly. Each employee sees
a personal QR badge. Use **Assign a daily manager** to set the scanner for a
date in Lebanon, Tennessee. The assigned manager lands on **Pool Staff Check-in**
when signing in. Pool Admin can open that screen for backup coverage and review
earlier attendance. Check-ins capture the server time and scanner and record
one arrival per employee per Central Time date. Deactivating staff blocks their
badge and pool tools and preserves attendance.

Choose **Temporarily closed** in Pool Admin for weather, chemical treatment or
maintenance. The member site shows the status right away on refresh. After
saving, the status editor offers the same optional member notice flow as the
Pro Shop, and **Send pool notice** is available to publish a follow-up.

The `create-pool-staff` Edge Function is deployed for the preview origin with
gateway JWT verification disabled because the handler verifies the signed-in user
and checks their Pool Admin permission before provisioning an account. Badge
images are generated and decoded in the browser.
