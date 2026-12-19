import i18n from "i18next";
import { initReactI18next } from "react-i18next";
// Both locales are part of the app bundle and are registered synchronously below, when this module is first evaluated:
// before any route (server-rendered or client-only) can render, on the server, in the browser and in tests. No t()
// call can ever run before its texts exist, and nothing depends on a download that can fail or arrive late.
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";

export type Lang = "en" | "tr";
export const LANG_STORAGE_KEY = "dsvh-language";
/** Mirrors the saved choice for the server, which renders the public pages in that language. */
export const LANG_COOKIE = "dsvh-language";

export const RESOURCES = { en: { translation: en }, tr: { translation: tr } } as const;

export function isLang(v: unknown): v is Lang {
  return v === "en" || v === "tr";
}

function savedLanguage(): Lang | null {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(saved) ? saved : null;
  } catch {
    return null; // storage unavailable
  }
}

/** Before sign-in: saved choice, then browser language (Turkish if it starts with "tr"), else English. */
export function detectLanguage(): Lang {
  if (typeof window === "undefined") return "en";
  return (
    savedLanguage() ?? ((navigator.language || "").toLowerCase().startsWith("tr") ? "tr" : "en")
  );
}

/** The language the server rendered this page in (`<html data-lang>`), so hydration renders the same text. */
function pageLanguage(): Lang | null {
  if (typeof document === "undefined") return null;
  const lang = document.documentElement.getAttribute("data-lang");
  return isLang(lang) ? lang : null;
}

// initAsync: false (and inline resources) make init complete synchronously: language and texts are set when the
// import of this module returns.
void i18n.use(initReactI18next).init({
  resources: RESOURCES,
  lng: pageLanguage() ?? detectLanguage(),
  fallbackLng: "en",
  initAsync: false,
  interpolation: { escapeValue: false },
});

function applyHtmlLang(lang: Lang) {
  if (typeof document !== "undefined")
    document.documentElement.lang = lang === "tr" ? "tr" : "en-GB";
}
applyHtmlLang(currentLang());
i18n.on("languageChanged", (l) => applyHtmlLang(isLang(l) ? l : "en"));

export function currentLang(): Lang {
  return isLang(i18n.language) ? i18n.language : "en";
}

/**
 * The cookie's attributes (the inline script below repeats them). Over https it is a partitioned SameSite=None cookie,
 * so it also reaches the server from inside a cross-site frame (the Lovable preview); a language choice is not
 * sensitive. Plain http (local) cannot set those, so it stays Lax there.
 */
const COOKIE_ATTRS = "; path=/; max-age=31536000; ";
const HTTPS_ATTRS = "samesite=none; secure; partitioned";
const HTTP_ATTRS = "samesite=lax";

function writeLanguageCookie(lang: Lang) {
  try {
    const secure = window.location.protocol === "https:";
    document.cookie = `${LANG_COOKIE}=${lang}${COOKIE_ATTRS}${secure ? HTTPS_ATTRS : HTTP_ATTRS}`;
  } catch {
    /* ignore */
  }
}

/**
 * Inline script for the page head (plain ES5, no user data), run before the app's scripts: when the visitor's saved
 * choice differs from the language the server rendered (no cookie yet, e.g. a choice saved before the cookie existed),
 * it writes the cookie and reloads once, so the page is server-rendered and hydrated in the saved language. Switching
 * after hydration instead changed the text of route content that was still hydrating (a hydration mismatch). The
 * session flag stops a second reload where the cookie cannot reach the server (blocked cookies, a cross-site frame).
 */
export const LANGUAGE_COOKIE_SCRIPT = `(function(){try{var s=window.localStorage.getItem("${LANG_STORAGE_KEY}");var p=document.documentElement.getAttribute("data-lang");if((s!=="en"&&s!=="tr")||!p||s===p)return;document.cookie="${LANG_COOKIE}="+s+"${COOKIE_ATTRS}"+(window.location.protocol==="https:"?"${HTTPS_ATTRS}":"${HTTP_ATTRS}");if(document.cookie.indexOf("${LANG_COOKIE}="+s)<0||window.sessionStorage.getItem("dsvh-language-reload"))return;window.sessionStorage.setItem("dsvh-language-reload","1");window.location.reload()}catch(e){}})();`;

/**
 * After hydration: switch to the visitor's own choice when the server guessed differently (no saved choice, a browser
 * language other than the request's), and keep the cookie in step with a saved choice for the next server render.
 */
export function syncLanguageAfterHydration() {
  const saved = savedLanguage();
  if (saved) writeLanguageCookie(saved);
  const lang = detectLanguage();
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
}

export function setLanguage(lang: Lang) {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
  writeLanguageCookie(lang);
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
}

export function dateLocale(lang: string = i18n.language) {
  return lang === "tr" ? "tr-TR" : "en-GB";
}

export function formatDate(
  value: string | Date,
  opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
) {
  return new Intl.DateTimeFormat(dateLocale(), { timeZone: "Europe/London", ...opts }).format(
    new Date(value),
  );
}

const ERROR_KEYS: Record<string, string> = {
  // Event venue pin (20270113090000_event_pin.sql)
  "Only in-person events have a map pin": "events.pin.online",
  "The pin must be in the UK": "events.pin.outsideUk",
  // Event feedback (20270111090000_event_feedback.sql)
  "Please give a rating from 1 to 5": "feedback.ratingRequired",
  "Feedback is closed": "feedback.state.closed",
  // Ticket types (20270106090000_ticket_types.sql)
  "Invalid tickets": "tickets.errors.invalid",
  "Please choose your tickets": "tickets.errors.choose",
  "Ticket sales are closed": "tickets.errors.salesClosedNow",
  "Too many tickets of one type": "tickets.errors.tooManyOfType",
  "Please name every person": "tickets.errors.people",
  "Invalid people": "tickets.errors.invalidPeople",
  "Invalid ticket types": "tickets.errors.invalidTypes",
  "Ticket capacity is below the places booked": "tickets.errors.capacityBelowBookedServer",
  // Mailing list (20270101090000_mailing_list.sql, 20270101090100_mailing_list_full_control.sql)
  "Please choose a branch": "subscribe.branchRequired",
  "Invalid segment": "mailing.errors.invalidSegment",
  "Segment not found": "mailing.errors.segmentNotFound",
  "A segment with this name already exists": "mailing.errors.segmentExists",
  "Too many segments": "mailing.errors.tooManySegments",
  "Invalid tag name": "mailing.errors.invalidTag",
  "A tag with this name already exists": "mailing.errors.tagExists",
  "Too many tags": "mailing.errors.tooManyTags",
  "Tag not found": "mailing.errors.tagNotFound",
  "Contact not found": "mailing.errors.contactNotFound",
  "Too many test emails, try again later": "announce.tooManyTests",
  // Registration questions (20261231090000_event_registration_forms.sql)
  "Please answer every required question": "eventQuestions.answerErrors.fix",
  "Invalid answer": "eventQuestions.answerErrors.fix",
  "Invalid questions": "eventQuestions.errors.fix",
  "A question with answers cannot change type": "eventQuestions.serverErrors.typeLocked",
  "Sharing has ended for this event": "eventQuestions.serverErrors.sharingEnded",
  // Messages (20261228090000_messages.sql)
  "Choose who to message": "messages.errors.choose",
  "A conversation can have up to 20 people": "messages.errors.tooMany",
  "You cannot message one of these people": "messages.errors.notAllowed",
  "You can start up to 10 conversations a day": "messages.errors.dailyLimit",
  "You can send up to 60 messages an hour": "messages.errors.hourlyLimit",
  "Add a note (up to 1,000 characters)": "messages.errors.note",
  "You have already reported this message": "messages.errors.alreadyReported",
  "You can send up to 10 reports a day": "messages.errors.reportLimit",
  // Contact us (20261227090100_contact_messages.sql)
  "Choose one of your branches": "contact.errors.branch",
  "Subject is required (up to 120 characters)": "contact.errors.subject",
  "Message is required (up to 2,000 characters)": "contact.errors.body",
  "You can send up to 5 messages a day": "contact.errors.dailyLimit",
  "You can send up to 30 replies a day": "contact.errors.replyLimit",
  // Core team and meeting audience (20261226090100_core_team_meeting_audience.sql)
  "Choose who the meeting is for": "errors.meetingAudienceRequired",
  "Only the Core team can hold a Core team only meeting": "errors.meetingCoreOnlyCreator",
  "Only the person who created this meeting can make it private":
    "errors.meetingPrivateCreatorOnly",
  "Tasks from a private meeting cannot be assigned to a group": "errors.meetingPrivateNoGroup",
  "Guest name is required": "errors.meetingGuestName",
  "Guest email is not valid": "errors.meetingGuestEmail",
  "Guest organisation is too long": "errors.meetingGuestOrganisation",
  "Too many guests": "errors.meetingGuestsTooMany",
  "Only Core team members can be invited to this meeting": "errors.meetingCoreInvitee",
  "Some invitees are not in the Core team": "errors.meetingCoreInviteesLeft",
  "Core team is only for volunteers and trustees": "errors.coreTeamRoles",
  "Confirm making these decisions visible to all volunteers": "errors.carryOpenToAllConfirm",
  // Media tab (20261216090000_media_library.sql)
  "Album title is required": "media.errors.albumTitle",
  "Invalid album values": "media.errors.invalidAlbum",
  "Choose an album or an event": "media.errors.chooseTarget",
  "Album not found": "media.errors.albumNotFound",
  "Event not found": "media.errors.eventNotFound",
  "Invalid media file": "media.errors.invalidFile",
  "Image copies are missing": "media.errors.copiesMissing",
  "Invalid media selection": "media.errors.invalidSelection",
  "Invalid photo order": "media.errors.invalidOrder",
  "Chapter not found": "media.errors.chapterNotFound",
  "Maximum 20 photos per request": "media.errors.maxPhotos",
  "Add at least one photo": "media.errors.addPhoto",
  "Select at least one photo": "media.errors.selectPhoto",
  "Request is already decided": "media.errors.decided",
  "Album title confirmation required": "media.errors.albumConfirm",
  "Change the event cover first": "media.errors.eventCover",
  "Event page photos can only be moved to an album": "media.errors.eventPageToAlbum",
  "A public event must keep at least one photo": "media.errors.publicKeepsPhoto",
  "Copied files are missing": "media.errors.moveFailed",
  "Moving the photo failed": "media.errors.moveFailed",
  "Invalid album cover": "media.errors.invalidCover",
  "Event has not started yet": "media.errors.notStarted",
  "Choose a branch to follow": "errors.chooseFollowBranch",
  "Only followers can apply to volunteer": "errors.notFollower",
  "You already have an open application": "errors.openApplication",
  "This application is no longer open": "errors.applicationClosed",
  "Tell us how you would like to help (30 to 500 characters)": "errors.volunteerHelp",
  "Choose how much time you can give": "errors.volunteerTime",
  "Please confirm the volunteering commitment": "errors.volunteerCommitment",
  "Invalid volunteer application": "errors.volunteerInvalid",
  "The applicant is no longer a follower": "errors.applicantChanged",
  "Decline reason must be at least 10 characters": "errors.declineShort",
  "Follow at least one branch": "errors.followOne",
  "Branch not found": "errors.branchNotFound",
  "Region not found": "errors.regionNotFound",
  "Only members can request events": "errors.membersOnlyRequests",
  "Registrant details are not available": "errors.noRegistrantDetails",
  "This role cannot be assigned in the app": "errors.roleNotAssignable",
  "Choose a region": "errors.chooseRegion",
  "Assign a branch first": "errors.assignBranchFirst",
  "The last active National Coordinator cannot be removed": "errors.lastNc",
  "National Coordinators cannot be deleted in the app": "errors.ncCannotBeDeleted",
  "Followers delete their account directly": "errors.followersDeleteDirectly",
  "Two-factor authentication required": "errors.mfaRequired",
  "The name does not match": "errors.nameMismatch",
  "This branch still has active users": "errors.branchInUse",
  "This branch still has upcoming events": "errors.branchHasEvents",
  "This region still has active users": "errors.regionInUse",
  "This region still has upcoming events": "errors.regionHasEvents",
  "Restore the region first": "errors.restoreRegionFirst",
  "This item has history and stays archived": "errors.structureHistory",
  "A region with this name already exists": "errors.regionExists",
  "A branch with this name already exists": "errors.branchExists",
  "Name must be 2 to 80 characters": "errors.nameLength",
  "Date range must be at most 12 months": "errors.dateRange",
  "Invalid recurrence rule": "events.repeat.invalidRule",
  "Regional directors create events directly": "requests.errors.directorsCreate",
  "Branch managers create branch events directly": "requests.errors.managersCreateBranch",
  "Too many open requests": "requests.errors.tooMany",
  "Request title is required": "requests.errors.titleRequired",
  "Proposed date is required": "requests.errors.dateRequired",
  "Proposed date must be in the future": "requests.errors.future",
  "Invalid request values": "requests.errors.invalid",
  "Request can no longer be changed": "requests.errors.locked",
  "Request already decided": "requests.errors.decided",
  "Request already under review": "requests.errors.underReview",
  "Decline reason is required": "requests.errors.declineReason",
  "You cannot review your own request": "requests.errors.ownReview",
  "Request not found": "requests.errors.notFound",
  "Privacy notice must be accepted": "privacy.errors.mustAccept",
  "Privacy notice version is out of date": "privacy.errors.outdated",
  "Privacy notice not accepted": "privacy.errors.notAccepted",
  "Invalid consent values": "privacy.errors.invalidConsent",
  "Organiser is required": "requests.errors.organizer",
  "Invalid request source": "requests.errors.source",
  "Source link must use https": "requests.errors.sourceUrl",
  "Maximum 3 files per request": "requests.errors.tooManyFiles",
  "Invalid request file": "requests.errors.invalidFile",
  "Request scope and type cannot be changed": "requests.errors.scopeType",
  "Request files could not be loaded": "requests.errors.filesLoad",
  "Registration is closed": "registrations.errors.closed",
  "Event has ended": "registrations.errors.ended",
  "Event has started": "registrations.errors.started",
  "Event has not started": "registrations.errors.notStarted",
  "Registration not found": "registrations.errors.notFound",
  "Invalid number of places": "guest.errors.places",
  "Invalid guest details": "guest.errors.details",
  "An email is needed to keep them informed": "walkIn.errors.emailForUpdates",
  "Already registered for this event": "walkIn.errors.already",
  "Link is no longer valid": "guest.errors.link",
  "Invalid subscriber details": "subscribe.errors.details",
  "Verification failed": "guest.errors.verification",
  "Public forms unavailable": "guest.errors.unavailable",
  "Invalid attendance status": "registrations.errors.invalidAttendance",
  "Recurrence has no upcoming events": "events.repeat.noUpcoming",
  "Item cannot be restored": "recycleBin.restoreUnavailable",
  "Item cannot be purged": "recycleBin.purgeUnavailable",
  "Account restoration failed": "recycleBin.restoreFailed",
  "Account erasure failed": "recycleBin.purgeFailed",
  "Permanent deletion confirmation required": "recycleBin.typeDelete",
  "User is banned": "recycleBin.accountDeleted",
  "Event title confirmation required": "events.titleMismatch",
  "Event cannot be restored": "events.restoreUnavailable",
  "Event restoration files missing": "events.restoreFilesMissing",
  "Required publish fields missing": "events.requiredNote",
  "Event cannot be deleted": "events.deleteUnavailable",
  "Event deletion cleanup failed": "events.deleteCleanupFailed",
  "Event files still exist": "events.deleteCleanupFailed",
  "Event deletion not prepared": "events.deleteCleanupFailed",
  "Event title and organizer are required": "events.required",
  "Invalid event values": "events.invalid",
  "Invalid donate link": "branchSettings.invalidUrl",
  "Invalid charity number": "branchSettings.invalidCharity",
  "Invalid contact email": "branchSettings.invalidEmail",
  "Invalid social link": "branchSettings.invalidSocial",
  "Invalid event dates or capacity": "events.invalid",
  "Invalid event scope": "events.invalid",
  "Event end must be after start": "events.dateError",
  "Published event cannot end in the past": "events.pastPublishError",
  "Online meeting link must use https": "events.onlineUrlError",
  "Invalid event file": "events.fileError",
  "Maximum 5 files per event": "events.tooManyFiles",
  "Event file exceeds 10 MB": "events.fileTooLarge",
  "Event file upload failed": "events.fileUploadFailed",
  "Invalid event file order": "events.orderError",
  "Cover must be an image": "events.orderError",
  "Remove stored file first": "events.removeFirst",
  "Invalid London time": "events.timeError",
  "Deactivate the user first": "errors.deactivateFirst",
  "Invalid deletion audit entry": "errors.generic",
  "No pending deletion request": "errors.noPendingRequest",
  "Task not found": "errors.workTaskNotFound",
  "Meeting not found": "errors.workMeetingNotFound",
  "This person cannot be assigned": "errors.workCannotAssign",
  "This person cannot receive your request": "errors.workCannotRequest",
  "Title is required": "errors.workTitleRequired",
  "Reminder settings are not valid": "errors.workReminders",
  "Linked event must be in the same scope": "errors.workEventScope",
  "End must be after start": "errors.workEndAfterStart",
  "Online link must start with https://": "errors.workOnlineUrl",
  "Location is required": "errors.workLocation",
  "Invitee is not in this scope": "errors.workInviteeScope",
  "Too many invitees": "errors.workTooManyInvitees",
  "Too many assignees": "errors.workTooManyAssignees",
  "Too many agenda items": "errors.workTooManyItems",
  "Task group not found": "errors.taskGroupNotFound",
  "This group has no members to assign": "errors.taskGroupNoMembers",
  "This person is already in the group": "errors.taskGroupAlreadyMember",
  "A task group needs at least one member": "errors.taskGroupLastMember",
  "This agenda item cannot be carried over": "errors.carryOverItem",
  "Decision text is required": "errors.workDecisionText",
  "File type is not allowed": "errors.workFileType",
  "Too many files": "errors.workTooManyFiles",
  "You cannot take this task": "errors.cannotTakeTask",
  "You cannot leave this task": "errors.cannotLeaveTask",
  "Decline reason is too short": "errors.declineShort",
  "Meeting files still exist": "errors.workMeetingFiles",
  "Meeting deletion cleanup failed": "errors.workMeetingFiles",
  // Tasks + Meetings v2
  "Only done tasks can be archived": "errors.taskArchiveNotDone",
  "Note text is required": "errors.taskNoteRequired",
  "Too many notes": "errors.taskNoteTooMany",
  "Too many mentions": "errors.taskNoteTooManyMentions",
  "This person cannot see the task": "errors.taskNoteMentionHidden",
  "Too many tasks": "errors.taskTooMany",
  "Choose at least one person": "errors.taskChooseAssignee",
  "Repeat settings are not valid": "errors.meetingRepeatInvalid",
  "A recurring meeting can span at most 12 months": "errors.meetingRepeatTooLong",
  "Agenda items are not valid": "errors.meetingAgendaInvalid",
  "Not a recurring meeting": "errors.meetingNotRecurring",
  "Delete the meeting instead": "errors.meetingDeleteThroughMeeting",
  "The category of a meeting cannot change": "errors.meetingCategoryFixed",
  "Add files on the meeting page": "errors.meetingFilesOnMeeting",
  "Recurring meetings are created from the meeting form": "errors.meetingRepeatFromMeetingForm",
  "This notice cannot be changed": "errors.notificationLocked",
  // Public events v2: managers (cover image, past events, gallery, videos, announcements).
  "Public events need a cover image": "events.coverRequired",
  "Past event date must be in the past": "pastEvents.dateError",
  "Past events are edited from the past event form": "pastEvents.notEditable",
  "Maximum 12 photos per past event": "pastEvents.tooManyPhotos",
  "Only photos of public events can be shown in the gallery": "pastEvents.galleryOnlyPublic",
  "Videos can be added to public events only": "pastEvents.videosPublicOnly",
  "Invalid YouTube link": "pastEvents.invalidYoutube",
  "Maximum 6 videos per event": "pastEvents.tooManyVideos",
  "This video is already added": "pastEvents.duplicateVideo",
  "Only upcoming public events can be announced": "announce.onlyUpcoming",
  "Current password is incorrect": "profile.password.errors.currentWrong",
  "New password should be different from the old password.": "errors.passwordSame",
  "New password should be different from the old password": "errors.passwordSame",
  "Password update requires reauthentication.": "errors.passwordReauth",
  "Password update requires reauthentication": "errors.passwordReauth",
  "Not allowed": "errors.notAllowed",
  "Enter a valid UK postcode": "errors.postcodeInvalid",
  "Not signed in": "errors.notSignedIn",
  "Only active Regional Directors can change roles": "errors.directorOnlyRoles",
  "Branch Managers can only switch between Volunteer and Trustee": "errors.trusteeSwitchOnly",
  // 20261223090000: Branch Managers choose Follower, Volunteer or Trustee; the one-step volunteer note.
  "Branch Managers can choose Follower, Volunteer or Trustee": "errors.bmRoleChoice",
  "The note can be at most 500 characters": "errors.volunteerNoteTooLong",
  "Choose Volunteer or Trustee": "errors.chooseVolunteerOrTrustee",
  "Only active Regional Directors can move users": "errors.directorOnlyMove",
  "Profile not found": "errors.profileNotFound",
  "Regional Directors cannot be deleted": "errors.directorCannotBeDeleted",
  "Regional Directors must contact the Dialogue Society office to delete their account":
    "errors.directorSelfDelete",
  "Role must be Volunteer or Branch Manager; Regional Director cannot be assigned":
    "errors.invalidRole",
  "The new branch must belong to your region": "errors.branchOutsideRegion",
  "This deletion request is no longer pending": "errors.requestNotPending",
  "User not found": "errors.userNotFound",
  "You already have a pending deletion request": "errors.alreadyRequested",
  "You cannot change your own role": "errors.ownRole",
  "You cannot change your own status": "errors.ownStatus",
  "You cannot delete your own account here": "errors.ownDelete",
  "You cannot manage this user": "errors.cannotManage",
  "You cannot move your own branch": "errors.ownBranch",
  "Deletion could not be logged. The account has not been deleted.": "errors.deleteNotLogged",
  "The account could not be deleted. The failed attempt was recorded; any related deletion request remains pending. Please try again.":
    "errors.deleteFailedRecorded",
  "The account could not be deleted, and the failed attempt could not be recorded. Please try again.":
    "errors.deleteFailedUnrecorded",
  "The account was deleted and its history was saved, but the deletion request could not be marked completed.":
    "errors.deleteRequestNotCompleted",
  "Invalid login credentials": "errors.invalidLogin",
  "Email not confirmed": "errors.emailNotConfirmed",
  "User already registered": "errors.userExists",
};

/** Map known server/database messages to translation keys; anything else becomes a generic error. */
export function errorKey(e: unknown): string {
  const msg =
    e && typeof e === "object" && "message" in e
      ? String((e as { message: unknown }).message)
      : typeof e === "string"
        ? e
        : "";
  if (ERROR_KEYS[msg]) return ERROR_KEYS[msg];
  if (/password/i.test(msg) && /(weak|short|least|characters)/i.test(msg))
    return "errors.weakPassword";
  return "errors.generic";
}

export function translateError(e: unknown) {
  return i18n.t(errorKey(e));
}

export default i18n;
