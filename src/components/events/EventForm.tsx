import { lazy, Suspense, useState, useRef, useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUp, ArrowDown, Trash2, FileText, Image, Upload } from "lucide-react";
import { useAuth } from "@/lib/auth";
import {
  CALENDAR_CATEGORIES,
  EVENT_CATEGORIES,
  EVENT_FILE_ACCEPT,
  isMeetingEvent,
  eventFileExtension,
  eventFileKind,
  type EventFileKind,
  londonInput,
  londonToIso,
  MAX_EVENT_FILES,
  type HubEvent,
  type EventMedia,
  eventTimeState,
} from "@/lib/event-rules";
import {
  prepareEventFile,
  preparedImageSize,
  uploadEventFile,
  uploadImageVariants,
  removeStoredEventFile,
} from "@/lib/event-files";
import {
  saveEvent,
  eventBranches,
  reserveEventMedia,
  deleteEventMedia,
  reorderEventMedia,
  createSeries,
  updateSeriesEvent,
  setEventMediaSize,
  setEventMediaVariants,
  setEventMediaGallery,
} from "@/lib/events.functions";
import {
  buildRule,
  defaultRepeat,
  parseRule,
  type RepeatStart,
  type RepeatState,
  type SeriesInfo,
} from "@/lib/recurrence";
import { validateEventForm } from "@/lib/event-form-rules";
import {
  audienceForScope,
  initialMeetingAudience,
  nonCoreInvitees,
  validateMeetingForm,
  type MeetingAudience,
} from "@/lib/meetings";
import { createMeeting, listMeetingPeople } from "@/lib/meetings.functions";
import { listMyWorkScopes } from "@/lib/work-scopes";
import { translateError } from "@/lib/i18n";
import type { EventCopy } from "@/lib/event-duplicate";
import { refreshEventLists } from "@/lib/event-cache";
import { isShareable } from "@/lib/event-share";
import { setLiveEvent } from "@/lib/live-event";
import { toast } from "@/lib/toast";
import { canTickGallery } from "@/lib/gallery-limit";
import { normalisePostcode } from "@/lib/branch-map";
import { previewPostcode, saveEventPin, saveEventPostcode } from "@/lib/event-location.functions";
import { findPostcode, splitVenue, venuePoint, type VenuePoint } from "@/lib/event-key-info";
import { joinVenue, type PlaceSuggestion } from "@/lib/place-search";
import { VenueSearch } from "./VenueSearch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { EventDialog } from "./EventDialog";
import { RepeatFields } from "./RepeatFields";
import { DateField, DateTimeField } from "./DateTimeField";
import type { SeriesMode } from "./RecurringScopeDialog";
import { FormSection } from "./FormSection";
import { QuestionBuilder } from "./QuestionBuilder";
import { getEventQuestions, saveEventQuestions } from "@/lib/event-questions.functions";
import { getTicketSettings, saveTicketSettings } from "@/lib/tickets.functions";
import {
  draftFromTicketType,
  sameTicketSettings,
  ticketDraftErrors,
  toTicketTypeInput,
  type TicketTypeDraft,
} from "@/lib/tickets";
import { TicketTypesEditor } from "./TicketTypesEditor";
import {
  draftErrors,
  draftFromQuestion,
  sameQuestions,
  toQuestionInput,
  type DraftQuestion,
} from "@/lib/event-questions";
import { MeetingRepeatFields } from "./MeetingRepeatFields";
import { MediaCoverPicker } from "./MediaCoverPicker";
import {
  defaultMeetingRepeat,
  meetingRecurrenceOf,
  meetingRepeatError,
  type MeetingRepeatState,
} from "@/lib/event-meeting-repeat";
import { PeopleCombobox } from "@/components/work/PeopleCombobox";
import { MeetingAudienceField, useCoreTeamAllowed } from "@/components/meetings/CoreTeamParts";
import { MeetingAudienceReach } from "@/components/meetings/MeetingAudienceReach";
import {
  MeetingGuestsField,
  guestsInput,
  type GuestDraft,
} from "@/components/meetings/MeetingGuestsField";

/** Collapsible sections of the form (all collapsed when the form opens). */
const SECTIONS = [
  "description",
  "location",
  "registration",
  "tickets",
  "questions",
  "audience",
  "files",
  "repeat",
] as const;
type Section = (typeof SECTIONS)[number];

type Item = {
  key: string;
  name: string;
  kind: EventFileKind;
  file?: File;
  media?: EventMedia;
  preview?: string;
  /** "Show in public gallery" (images of public, non-recurring events). */
  inGallery?: boolean;
};
/**
 * Create or edit an event. Title, category, date/time and place are always visible; the rest sits in collapsed sections
 * that open on a validation error. With `series` + `seriesMode`, saves an occurrence of a recurring event ('this',
 * 'following' or 'all'). Creating with the category "Meeting" turns it into a meeting form (invitees, meeting repeat)
 * that saves through createMeeting and opens the meeting page. With `copy`, a new event filled from another one.
 */
// The pin picker's map (Leaflet) loads only when an in-person event has a located venue.
const EventVenueMap = lazy(() => import("./EventVenueMap"));

export function EventForm({
  event,
  copy,
  series,
  seriesMode,
  onClose,
  onSaved,
}: {
  event?: HubEvent;
  /** "Duplicate": a new event filled from another one, without dates (DuplicateEventDialog). Never with `event`. */
  copy?: EventCopy;
  series?: SeriesInfo | null;
  seriesMode?: SeriesMode;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { session, roles, profile } = useAuth();
  // What fills the fields: the edited event, or the one being duplicated.
  const source = event ?? copy?.event;
  const director = roles.includes("regional_director");
  // National Coordinators create national events only (no branch or region).
  const nc = roles.includes("national_coordinator");
  const qc = useQueryClient();
  const createSeriesFn = useServerFn(createSeries),
    updateSeriesFn = useServerFn(updateSeriesEvent);
  const save = useServerFn(saveEvent),
    branchesFn = useServerFn(eventBranches),
    reserve = useServerFn(reserveEventMedia),
    remove = useServerFn(deleteEventMedia),
    reorder = useServerFn(reorderEventMedia),
    setSize = useServerFn(setEventMediaSize),
    setVariants = useServerFn(setEventMediaVariants),
    setGallery = useServerFn(setEventMediaGallery);
  const branches = useQuery({
    queryKey: ["event-branches", session?.user.id],
    queryFn: () => branchesFn(),
  });
  // Registration questions: loaded once when editing, saved after the event (only when they changed).
  const questionsFn = useServerFn(getEventQuestions),
    saveQuestionsFn = useServerFn(saveEventQuestions);
  const [questions, setQuestions] = useState<DraftQuestion[]>(copy?.questions ?? []);
  const loadedQuestions = useRef<DraftQuestion[]>([]);
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>({});
  const existingQuestions = useQuery({
    queryKey: ["event-questions", event?.id],
    queryFn: () => questionsFn({ data: { eventId: event!.id } }),
    enabled: !!event?.id,
    staleTime: Infinity,
    gcTime: 0,
  });
  const questionsReady = !event?.id || existingQuestions.isSuccess;
  const questionsLoaded = useRef(false);
  useEffect(() => {
    if (!existingQuestions.data || questionsLoaded.current) return;
    questionsLoaded.current = true;
    const drafts = existingQuestions.data.map((q) => draftFromQuestion(q));
    loadedQuestions.current = drafts;
    setQuestions(drafts);
  }, [existingQuestions.data]);
  // Ticket types and "Collect each person's name" (a series: saved to its template and upcoming dates, as questions).
  const ticketSettingsFn = useServerFn(getTicketSettings),
    saveTicketsFn = useServerFn(saveTicketSettings);
  const [ticketTypes, setTicketTypes] = useState<TicketTypeDraft[]>(copy?.ticketTypes ?? []);
  const [collectNames, setCollectNames] = useState(
    event?.collect_names ?? copy?.collectNames ?? false,
  );
  const loadedTickets = useRef<{ collectNames: boolean; types: TicketTypeDraft[] }>({
    collectNames: event?.collect_names ?? false,
    types: [],
  });
  const [ticketErrors, setTicketErrors] = useState<Record<string, string>>({});
  const ticketsApply = !(event && isMeetingEvent(event));
  const existingTickets = useQuery({
    queryKey: ["event-ticket-settings", event?.id],
    queryFn: () => ticketSettingsFn({ data: { eventId: event!.id } }),
    enabled: !!event?.id && ticketsApply,
    staleTime: Infinity,
    gcTime: 0,
  });
  const ticketsReady = !event?.id || !ticketsApply || existingTickets.isSuccess;
  // An edit waits for its questions and ticket types before Save / Publish (saving before they load would clear them);
  // a failed load leaves the buttons on and the save explains why it cannot go ahead.
  const editLoading =
    !!event?.id &&
    !(event && isMeetingEvent(event)) &&
    (existingQuestions.isPending || (ticketsApply && existingTickets.isPending));
  const ticketsLoaded = useRef(false);
  useEffect(() => {
    if (!existingTickets.data || ticketsLoaded.current) return;
    ticketsLoaded.current = true;
    const types = existingTickets.data.types.filter((x) => !x.archived).map(draftFromTicketType);
    loadedTickets.current = { collectNames: existingTickets.data.collect_names, types };
    setTicketTypes(types);
    setCollectNames(existingTickets.data.collect_names);
  }, [existingTickets.data]);
  const [title, setTitle] = useState(source?.title ?? "");
  const [description, setDescription] = useState(source?.description ?? "");
  // The place as two fields, stored as one text ("Venue, street, town, postcode"); an older event is split at its
  // first line break or comma.
  const sourceVenue = splitVenue(source?.location ?? "");
  const [venueName, setVenueName] = useState(sourceVenue.venue);
  const [venueAddress, setVenueAddress] = useState(sourceVenue.address ?? "");
  const location = joinVenue(venueName, venueAddress);
  const setLocation = (value: string) => {
    const split = splitVenue(value);
    setVenueName(split.venue);
    setVenueAddress(split.address ?? "");
  };
  const [organizer, setOrganizer] = useState(source?.organizer ?? "Dialogue Society");
  // A meeting's calendar entry is edited through its meeting; an event never becomes a meeting (or back).
  const editingMeeting = !!event && isMeetingEvent(event);
  const categories = event
    ? editingMeeting
      ? CALENDAR_CATEGORIES
      : EVENT_CATEGORIES
    : copy
      ? EVENT_CATEGORIES
      : CALENDAR_CATEGORIES;
  const initialCategory = CALENDAR_CATEGORIES.find((c) => c === source?.category) ?? "dialogue";
  const [category, setCategory] = useState<(typeof CALENDAR_CATEGORIES)[number]>(initialCategory);
  const meetingMode = !event && isMeetingEvent({ category });
  const navigate = useNavigate();
  const createMeetingFn = useServerFn(createMeeting),
    scopesFn = useServerFn(listMyWorkScopes),
    peopleFn = useServerFn(listMeetingPeople);
  const [open, setOpen] = useState<Partial<Record<Section, boolean>>>({});
  const toggle = (name: Section) => setOpen((current) => ({ ...current, [name]: !current[name] }));
  const [allDay, setAllDay] = useState(!!source?.all_day);
  // Timed events: a date input plus a quarter-hour time list per side; `start`/`end` are London "YYYY-MM-DDTHH:mm".
  const initialStart = event?.start_at ? londonInput(event.start_at) : "",
    initialEnd = event?.end_at ? londonInput(event.end_at) : "";
  const [startDay, setStartDay] = useState(initialStart.slice(0, 10)),
    [startTime, setStartTime] = useState(initialStart.slice(11, 16));
  const [endDay, setEndDay] = useState(initialEnd.slice(0, 10)),
    [endTime, setEndTime] = useState(initialEnd.slice(11, 16));
  const start = startDay && startTime ? `${startDay}T${startTime}` : "",
    end = endDay && endTime ? `${endDay}T${endTime}` : "";
  const [startDate, setStartDate] = useState(event?.start_date ?? "");
  const [endDate, setEndDate] = useState(
    event?.end_date && event.end_date !== event.start_date ? event.end_date : "",
  );
  const [locationType, setLocationType] = useState<"in_person" | "online">(
    source?.location_type === "online" ? "online" : "in_person",
  );
  const [onlineUrl, setOnlineUrl] = useState(source?.online_url ?? "");
  // "To be announced" (in-person, single events): the place is cleared and published later (update emails).
  const [locationTba, setLocationTba] = useState(!!source?.location_tba);
  const [maxPlaces, setMaxPlaces] = useState(String(source?.max_places ?? 1));
  // Optional venue postcode for the public map (in-person single events); without one the branch location is used.
  const [postcode, setPostcode] = useState(source?.postcode ?? "");
  const savePostcode = useServerFn(saveEventPostcode);
  // End follows Start + 2 hours until the user edits End themselves.
  const endTouched = useRef(!!event?.end_at);
  function setStart(day: string, time: string) {
    setStartDay(day);
    setStartTime(time);
    if (endTouched.current || !day || !time) return;
    try {
      const value = londonInput(
        new Date(Date.parse(londonToIso(`${day}T${time}`)) + 2 * 3600 * 1000),
      );
      setEndDay(value.slice(0, 10));
      setEndTime(value.slice(11, 16));
    } catch {
      /* invalid London time is reported on submit */
    }
  }
  function setEnd(day: string, time: string) {
    endTouched.current = true;
    setEndDay(day);
    setEndTime(time);
  }
  const [capacity, setCapacity] = useState(source?.capacity?.toString() ?? "");
  const [registrationEnabled, setRegistrationEnabled] = useState(
    source?.registration_enabled ?? true,
  );
  const [scope, setScope] = useState<"branch" | "region" | "national">(
    nc || source?.scope === "national"
      ? "national"
      : source?.scope === "region"
        ? "region"
        : "branch",
  );
  // Members only (default) or public: followers and the signed-out website.
  const [audience, setAudience] = useState<"members" | "public">(
    source?.audience === "public" ? "public" : "members",
  );
  const [branch, setBranch] = useState(
    source?.branch_id ?? (director ? "" : (profile?.branch_id ?? "")),
  );
  const [items, setItems] = useState<Item[]>(
    (event?.media ?? []).map((m) => ({
      key: m.id,
      name: m.original_name || (m.storage_path.split("/").pop() ?? m.id),
      kind: m.kind === "pdf" ? "pdf" : m.kind === "document" ? "document" : "image",
      media: m,
      inGallery: !!m.in_gallery,
    })),
  );
  const attached = useRef<EventMedia[]>(event?.media ?? []);
  const [savedId, setSavedId] = useState(event?.id ?? null);
  // Meeting mode: invitees from the meeting's scope, and the meeting repeat.
  const [invitees, setInvitees] = useState<string[]>([]);
  // Who it is for: a choice with a default (branch: All volunteers; region and national: none), never required.
  const [chosenAudience, setMeetingAudience] = useState<MeetingAudience | null | undefined>(
    undefined,
  );
  const [meetingGuests, setMeetingGuests] = useState<GuestDraft[]>([]);
  const coreAllowed = useCoreTeamAllowed();
  const [meetingRepeat, setMeetingRepeat] = useState<MeetingRepeatState>(defaultMeetingRepeat);
  const workScopes = useQuery({
    queryKey: ["work-scopes", session?.user.id],
    queryFn: () => scopesFn(),
    enabled: meetingMode && !!session,
    staleTime: 60000,
  });
  const regionId = (workScopes.data ?? []).find((s) => s.scope === "region")?.region_id ?? null;
  const meetingScope =
    scope === "national"
      ? { scope: "national" as const, branch_id: null, region_id: null }
      : scope === "region"
        ? { scope: "region" as const, branch_id: null, region_id: regionId }
        : { scope: "branch" as const, branch_id: branch || null, region_id: null };
  const meetingScopeReady =
    meetingScope.scope === "national" ||
    (meetingScope.scope === "region" ? !!meetingScope.region_id : !!meetingScope.branch_id);
  const meetingAudience: MeetingAudience | null =
    chosenAudience !== undefined
      ? chosenAudience
      : initialMeetingAudience(meetingScope.scope, null);
  // All volunteers / Core team only (20270118090000): the rule includes the people, so the picker is hidden.
  const meetingRule: "all" | "core" | null =
    meetingScope.scope === "branch" && (meetingAudience === "all" || meetingAudience === "core")
      ? meetingAudience
      : null;
  const people = useQuery({
    queryKey: [
      "meeting-people",
      session?.user.id,
      meetingScope.scope,
      meetingScope.branch_id,
      meetingScope.region_id,
    ],
    queryFn: () =>
      peopleFn({
        data: {
          scope: meetingScope.scope,
          branchId: meetingScope.branch_id,
          regionId: meetingScope.region_id,
        },
      }),
    enabled: meetingMode && meetingScopeReady && !!session,
    staleTime: 60000,
  });
  // Repeat: new events, or a series edited for 'following' / 'all'. Files of a series live on its media holder.
  const repeatEditable =
    !event || (!!event.series_id && (seriesMode === "following" || seriesMode === "all"));
  const [repeat, setRepeatState] = useState<RepeatState>(() =>
    series && repeatEditable ? parseRule(series.rule) : defaultRepeat(),
  );
  const repeatTouched = useRef(false);
  // "To be announced", places per registration and the gallery tick apply to single events only.
  const singleEvent = !event?.series_id && !(repeatEditable && repeat.freq !== "none");
  // The venue pin (in-person single events): from the saved point, or looked up from the postcode (the field, else a
  // postcode in the address). A dragged pin is stored on save (set_event_pin); a copy keeps its source's pin.
  const pinEligible = !meetingMode && singleEvent && locationType === "in_person" && !locationTba;
  const typedPostcode = normalisePostcode(postcode);
  const addressPostcode = typedPostcode ? null : findPostcode(location);
  const pinPostcode = pinEligible ? typedPostcode || addressPostcode || "" : "";
  const sourcePin = venuePoint(source?.latitude, source?.longitude);
  const [pin, setPin] = useState<VenuePoint | null>(sourcePin);
  const [pinMoved, setPinMoved] = useState(!event && !!sourcePin);
  const [pinMissing, setPinMissing] = useState(false);
  const lookPostcode = useServerFn(previewPostcode);
  const savePin = useServerFn(saveEventPin);
  // The postcode the pin was last placed from ("" = none yet); the saved point belongs to the saved postcode.
  const pinFrom = useRef(
    sourcePin ? (source?.postcode ?? findPostcode(source?.location ?? "") ?? "") : "",
  );
  /** A picked search suggestion fills the venue, the address, the postcode and the pin in one go (all editable). */
  function pickPlace(place: PlaceSuggestion) {
    // A plain address or a postcode keeps the venue name already typed.
    if (place.venue) setVenueName(place.venue);
    setVenueAddress(place.address);
    setPostcode(place.postcode ?? "");
    pinFrom.current = place.postcode ?? "";
    setPin({ latitude: place.latitude, longitude: place.longitude });
    setPinMoved(true);
    setPinMissing(false);
    if (pinEligible) setOpen((current) => ({ ...current, location: true }));
  }
  const pinMovedRef = useRef(pinMoved);
  pinMovedRef.current = pinMoved;
  useEffect(() => {
    if (!pinPostcode) {
      // The postcode was removed: a looked-up pin goes with it (the save drops the point); a dragged one stays.
      if (pinFrom.current && !pinMovedRef.current) setPin(null);
      pinFrom.current = "";
      setPinMissing(false);
      return;
    }
    if (pinPostcode === pinFrom.current) return;
    let live = true;
    const timer = window.setTimeout(() => {
      lookPostcode({ data: { postcode: pinPostcode } })
        .then((found) => {
          if (!live) return;
          pinFrom.current = pinPostcode;
          setPinMissing(!found);
          setPin(found ? { latitude: found.latitude, longitude: found.longitude } : null);
          setPinMoved(false);
        })
        .catch(() => undefined);
    }, 600);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [pinPostcode, lookPostcode]);
  // Where ticket types are saved: this event, or series-wide (template and upcoming dates, no sales windows).
  const ticketScope =
    event?.series_id && (seriesMode === "following" || seriesMode === "all")
      ? seriesMode
      : !event && !singleEvent
        ? ("all" as const)
        : ("event" as const);
  const seriesTickets = ticketScope !== "event";
  const hasImage = items.some((x) => x.kind === "image");
  function setRepeat(next: RepeatState) {
    repeatTouched.current = true;
    setRepeatState(next);
  }
  const mediaTarget = useRef<string | null>(
    event?.series_id ? (series?.media_event_id ?? null) : (event?.id ?? null),
  );
  const repeatStart: RepeatStart = allDay
    ? { date: startDate, allDay: true }
    : { date: startDay, time: startTime, allDay: false };
  const [busy, setBusy] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState("");
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const previews = useRef<string[]>([]);
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), []);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  function fieldError(key: string) {
    return fieldErrors[key] ? (
      <p id={`event-form-${key}-error`} role="alert" className="text-sm text-destructive">
        {t(fieldErrors[key])}
      </p>
    ) : null;
  }
  /** `asCover`: the (single) added image goes first, so it becomes the cover ("Choose from Media"). */
  async function addFiles(files: FileList | File[] | null, asCover = false) {
    if (!files) return;
    setPreparing(true);
    setError("");
    setFileErrors([]);
    const next = [...items];
    const rejected: string[] = [];
    for (const original of Array.from(files)) {
      try {
        const file = await prepareEventFile(original, next.length);
        const kind = eventFileKind(eventFileExtension(file.type, file.name)) ?? "document";
        const preview = kind === "image" ? URL.createObjectURL(file) : undefined;
        if (preview) previews.current.push(preview);
        const item: Item = {
          key: crypto.randomUUID(),
          name: original.name,
          kind,
          file,
          ...(preview ? { preview } : {}),
        };
        if (asCover && kind === "image") next.unshift(item);
        else next.push(item);
      } catch (e) {
        rejected.push(t("events.fileRejected", { name: original.name, reason: translateError(e) }));
      }
    }
    setFileErrors(rejected);
    // Never leave a PDF as cover when images are available.
    if (next[0] && next[0].kind !== "image") {
      const i = next.findIndex((x) => x.kind === "image");
      if (i > 0) {
        const [cover] = next.splice(i, 1);
        if (cover) next.unshift(cover);
      }
    }
    setItems(next);
    setPreparing(false);
  }
  // A duplicated event's cover: added once, like a chosen file (re-encoded, uploaded when the copy is saved).
  const coverAdded = useRef(false);
  useEffect(() => {
    if (!copy || coverAdded.current) return;
    coverAdded.current = true;
    if (copy.cover) void addFiles([copy.cover], true);
    else if (copy.coverFailed) setFileErrors([t("events.duplicateCoverFailed")]);
    // Only when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function move(index: number, delta: number) {
    const next = [...items],
      item = next[index],
      other = next[index + delta];
    if (!item || !other) return;
    next[index] = other;
    next[index + delta] = item;
    if (next[0] && next[0].kind !== "image" && next.some((x) => x.kind === "image")) {
      setError(t("events.orderError"));
      return;
    }
    setItems(next);
    setError("");
  }
  /** Shows the errors: opens every section holding one, then focuses the first invalid field. */
  function showErrors(validation: Record<string, string>) {
    setFieldErrors(validation);
    const sectionOf: Record<string, Section> = {
      organizer: "description",
      capacity: "registration",
      "max-places": "registration",
      files: "files",
      "repeat-until": "repeat",
      "repeat-count": "repeat",
      "meeting-repeat-count": "repeat",
      postcode: "location",
      questions: "questions",
      tickets: "tickets",
      ...(director ? {} : { branch: "audience" as const, scope: "audience" as const }),
    };
    const opened = Object.keys(validation).flatMap((key) => {
      const section = sectionOf[key];
      return section ? [section] : [];
    });
    if (opened.length)
      setOpen((current) => ({ ...current, ...Object.fromEntries(opened.map((x) => [x, true])) }));
    const first = [
      "title",
      "category",
      "start",
      "end",
      "start-date",
      "end-date",
      "location-type",
      "location",
      "online-url",
      "postcode",
      "scope",
      "branch",
      "organizer",
      "capacity",
      "max-places",
      "files",
      "repeat-until",
      "repeat-count",
      "meeting-repeat-count",
      "tickets",
      "questions",
    ].find((key) => validation[key]);
    if (!first) return false;
    // Timed Start/End errors focus the missing half (date first).
    const target =
      !allDay && (first === "start" || first === "end")
        ? `${first}-${(first === "start" ? startDay : endDay) ? "time" : "date"}`
        : first === "files"
          ? "file-input"
          : first;
    // Two frames: a section opened above renders before the field is focused.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        // Ticket types and questions: the first invalid field of their section.
        const node = formRef.current?.querySelector<HTMLElement>(
          first === "tickets" || first === "questions"
            ? `#event-form-section-${first}-content [aria-invalid="true"]`
            : `[data-testid="event-form-${target}"]`,
        );
        node?.scrollIntoView({ behavior: "smooth", block: "center" });
        node?.focus();
      }),
    );
    return true;
  }
  /** Meeting mode: one meeting (or a recurring series) with its calendar entry, then the meeting page. */
  async function submitMeeting() {
    if (busy) return;
    const iso = (value: string) => {
      if (!value) return null;
      try {
        return londonToIso(value);
      } catch {
        return undefined;
      }
    };
    const startIso = iso(start),
      endIso = iso(end);
    const found = validateMeetingForm({
      title,
      start: startIso ? new Date(startIso) : null,
      end: endIso ? new Date(endIso) : null,
      location_type: locationType,
      location,
      online_url: onlineUrl,
    });
    const validation: Record<string, string> = {};
    if (found.title) validation["title"] = found.title;
    if (found.start || startIso === undefined)
      validation["start"] = found.start ?? "meetings.errors.start";
    if (found.end || endIso === undefined) validation["end"] = found.end ?? "meetings.errors.end";
    if (found.location) validation["location"] = found.location;
    if (found.online_url) validation["online-url"] = found.online_url;
    if (!meetingScopeReady)
      validation[director && scope === "branch" ? "branch" : "scope"] = "events.fieldRequired";
    if (
      meetingScope.scope === "branch" &&
      meetingAudience === "core" &&
      nonCoreInvitees(people.data ?? [], invitees).length
    )
      validation["meeting-audience"] = "errors.meetingCoreInviteesLeft";
    const repeatError = meetingRepeatError(meetingRepeat);
    if (repeatError) validation["meeting-repeat-count"] = repeatError;
    if (showErrors(validation) || !startIso || !endIso) return;
    setBusy(true);
    setError("");
    try {
      const id = await createMeetingFn({
        data: {
          ...meetingScope,
          title: title.trim(),
          description: description.trim() || null,
          starts_at: startIso,
          ends_at: endIso,
          location_type: locationType,
          location: locationType === "in_person" ? location.trim() || null : null,
          online_url: locationType === "online" ? onlineUrl.trim() || null : null,
          invitee_ids: invitees,
          audience: audienceForScope(meetingScope.scope, meetingAudience),
          guests: guestsInput(meetingGuests),
          recurrence: meetingRecurrenceOf(meetingRepeat),
        },
      });
      await Promise.all(
        ["events", "meetings", "meeting"].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      );
      toast.success(t("meetings.form.created"));
      onClose();
      void navigate({ to: "/meetings/$id", params: { id } });
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(status: "draft" | "published" | "cancelled") {
    if (busy) return;
    if (meetingMode) return submitMeeting();
    const timesChanged =
      !event ||
      event.status !== "published" ||
      allDay !== !!event.all_day ||
      (allDay
        ? startDate !== (event.start_date ?? "") ||
          (endDate || startDate) !== (event.end_date ?? event.start_date ?? "")
        : start !== (event.start_at ? londonInput(event.start_at) : "") ||
          end !== (event.end_at ? londonInput(event.end_at) : ""));
    const validation = validateEventForm(
      {
        title,
        allDay,
        start,
        end,
        startDate,
        endDate,
        locationType,
        location,
        onlineUrl,
        category,
        scope,
        branch,
        capacity,
        organizer,
        locationTba: singleEvent && locationType === "in_person" && locationTba,
        audience,
        hasImage,
        ...(singleEvent && registrationEnabled ? { maxPlaces } : {}),
      },
      status,
      { checkPast: timesChanged },
    );
    // A date without a time (or a time without a date) is never saved silently, even as a draft.
    if (!allDay)
      for (const [key, day, time] of [
        ["start", startDay, startTime],
        ["end", endDay, endTime],
      ] as const)
        if (!day !== !time) validation[key] ??= "events.fieldRequired";
    if (repeatEditable && repeat.freq !== "none") {
      // A series always needs its first date, even as a draft.
      if (allDay ? !startDate : !start)
        validation[allDay ? "start-date" : "start"] ??= "events.fieldRequired";
      if (repeat.ends === "on" && (!repeat.until || repeat.until < repeatStart.date))
        validation["repeat-until"] = "events.repeat.untilError";
      if (
        repeat.ends === "after" &&
        !(Number.isInteger(repeat.count) && repeat.count >= 1 && repeat.count <= 1000)
      )
        validation["repeat-count"] = "events.invalid";
    }
    const withPostcode = singleEvent && locationType === "in_person";
    const normalisedPostcode = withPostcode ? normalisePostcode(postcode) : "";
    if (normalisedPostcode === null) validation["postcode"] = "errors.postcodeInvalid";
    const questionProblems = meetingMode ? {} : draftErrors(questions);
    setQuestionErrors(questionProblems);
    if (Object.keys(questionProblems).length) validation["questions"] = "eventQuestions.errors.fix";
    const ticketProblems = meetingMode
      ? {}
      : ticketDraftErrors(
          seriesTickets
            ? ticketTypes.map((d) => ({ ...d, sales_start: "", sales_end: "" }))
            : ticketTypes,
        );
    setTicketErrors(ticketProblems);
    if (Object.keys(ticketProblems).length) validation["tickets"] = "tickets.errors.fix";
    if (!ticketsReady && !meetingMode) {
      setError(t("tickets.loading"));
      return;
    }
    if (!questionsReady && !meetingMode) {
      setError(t("eventQuestions.loading"));
      return;
    }
    if (showErrors(validation)) return;
    if (preparing) {
      setError(t("events.filePreparing"));
      return;
    }
    setBusy(true);
    setError("");
    setFileErrors([]);
    let id = savedId;
    try {
      const startIso = !allDay && start ? londonToIso(start) : null,
        endIso = !allDay && end ? londonToIso(end) : null;
      const tba = singleEvent && locationType === "in_person" && locationTba;
      const data = {
        title,
        description,
        location: tba ? "" : locationType === "online" ? location.trim() : location,
        location_type: locationType,
        online_url: locationType === "online" && onlineUrl.trim() ? onlineUrl.trim() : null,
        organizer: organizer.trim() || "Dialogue Society",
        category: EVENT_CATEGORIES.find((c) => c === category) ?? "other",
        all_day: allDay,
        start_date: allDay && startDate ? startDate : null,
        end_date: allDay && endDate ? endDate : null,
        start_at: startIso,
        end_at: endIso,
        capacity: capacity ? Number(capacity) : null,
        registration_enabled: registrationEnabled,
        location_tba: tba,
        max_places: singleEvent && registrationEnabled ? Number(maxPlaces) : 1,
        audience,
        scope:
          scope === "national"
            ? ("national" as const)
            : status === "draft" && director && !branch
              ? ("region" as const)
              : scope,
        branch_id: scope === "branch" && branch ? branch : null,
        status,
      };
      const rule = repeatEditable ? buildRule(repeat, repeatStart) : null;
      let createdSeries = false;
      if (!id) {
        if (rule) {
          // A series is created with its final status, except a public one, which needs its cover first: it starts
          // as a draft, its files go to the series' media holder, then the whole series is published.
          const created = await createSeriesFn({
            data: {
              event:
                audience === "public" && status === "published"
                  ? { ...data, status: "draft" }
                  : data,
              rule,
            },
          });
          id = created.eventId;
          mediaTarget.current = created.mediaEventId ?? id;
          createdSeries = !(audience === "public" && status === "published");
        } else {
          // Create a recoverable draft before uploading; publish only after all file operations succeed.
          id = await save({ data: { id: null, event: { ...data, status: "draft" } } });
          mediaTarget.current = id;
        }
        setSavedId(id);
      }
      const mediaId = mediaTarget.current ?? id;
      for (const old of [...attached.current]) {
        if (!items.some((x) => x.media?.id === old.id)) {
          await removeStoredEventFile(old.storage_path);
          await remove({ data: { id: old.id } });
          attached.current = attached.current.filter((m) => m.id !== old.id);
        }
      }
      const completed: Item[] = [];
      for (const item of items) {
        if (item.file) {
          const extension = eventFileExtension(item.file.type, item.file.name);
          if (
            extension !== "jpg" &&
            extension !== "png" &&
            extension !== "webp" &&
            extension !== "pdf" &&
            extension !== "docx" &&
            extension !== "pptx"
          )
            throw new Error("Invalid event file");
          let row: EventMedia | undefined;
          try {
            row = {
              ...(await reserve({
                data: {
                  eventId: mediaId,
                  kind: item.kind,
                  extension,
                  originalName: item.name.slice(0, 255),
                },
              })),
              url: null,
            };
            await uploadEventFile(row.storage_path, item.file);
            const size = item.kind === "image" ? preparedImageSize(item.file) : null;
            if (size) await setSize({ data: { id: row.id, ...size } });
            // Resized copies for the public pages; a failure keeps the original (never fatal).
            if (item.kind === "image") {
              const rowId = row.id;
              await uploadImageVariants(row.storage_path, item.file, () =>
                setVariants({ data: { id: rowId } }),
              );
            }
          } catch (e) {
            setFileErrors([
              t("events.fileRejected", { name: item.name, reason: translateError(e) }),
            ]);
            if (row) {
              await removeStoredEventFile(row.storage_path).catch(() => undefined);
              await remove({ data: { id: row.id } });
            }
            throw e;
          }
          const media = { ...row, url: item.preview ?? null };
          attached.current.push(media);
          const updated = {
            key: row.id,
            name: item.name,
            kind: item.kind,
            media,
            ...(item.preview ? { preview: item.preview } : {}),
            ...(item.inGallery !== undefined ? { inGallery: item.inGallery } : {}),
          };
          completed.push(updated);
          setItems((current) => current.map((x) => (x.key === item.key ? updated : x)));
        } else completed.push(item);
      }
      let ordered = completed;
      if (ordered[0] && ordered[0].kind !== "image") {
        const cover = ordered.find((x) => x.kind === "image");
        if (cover) ordered = [cover, ...ordered.filter((x) => x !== cover)];
      }
      await reorder({
        data: { eventId: mediaId, ids: ordered.flatMap((x) => (x.media ? [x.media.id] : [])) },
      });
      if (createdSeries) {
        /* already saved with its final status */
      } else if (!event && rule) {
        // A new public series: publish every occurrence now that the cover is uploaded.
        const updated = await updateSeriesFn({
          data: { id, mode: "all", event: data, rule: null },
        });
        id = updated.eventId;
      } else if (event?.series_id && seriesMode) {
        const updated = await updateSeriesFn({
          data: {
            id,
            mode: seriesMode,
            event: data,
            rule: seriesMode !== "this" && repeatTouched.current ? rule : null,
          },
        });
        id = updated.eventId;
        // Registered occurrences are never regenerated; those the new rule no longer produces stay as exceptions.
        if (updated.keptOffRule.length)
          toast.error(t("registrations.keptOffRule", { count: updated.keptOffRule.length }));
      } else await save({ data: { id, event: data } });
      // Registration questions (a series: its template and upcoming occurrences too).
      if (!meetingMode && !sameQuestions(questions, loadedQuestions.current)) {
        const scope =
          event?.series_id && (seriesMode === "following" || seriesMode === "all")
            ? seriesMode
            : !event && rule
              ? ("all" as const)
              : ("event" as const);
        const saved = await saveQuestionsFn({
          data: {
            eventId: id,
            questions: questions.map(toQuestionInput),
            scope,
            loadedFrom: event?.id && event.id !== id ? event.id : null,
          },
        });
        if (saved.failed) toast.error(t("eventQuestions.someFailed", { count: saved.failed }));
      }
      // Ticket types and "Collect each person's name" (only when they changed; a series as its questions).
      const ticketDraft = { collectNames, types: ticketTypes };
      if (!meetingMode && !sameTicketSettings(ticketDraft, loadedTickets.current)) {
        const savedTickets = await saveTicketsFn({
          data: {
            eventId: id,
            collectNames,
            types: ticketTypes.map(toTicketTypeInput),
            scope: ticketScope,
            loadedFrom: event?.id && event.id !== id ? event.id : null,
          },
        });
        if (savedTickets.failed)
          toast.error(t("tickets.someFailed", { count: savedTickets.failed }));
        const types = savedTickets.types.filter((x) => !x.archived).map(draftFromTicketType);
        loadedTickets.current = { collectNames: savedTickets.collect_names, types };
        setTicketTypes(types);
        await Promise.all(
          [
            ["event-ticket-options", id],
            ["attendee-list", id],
          ].map((queryKey) => qc.invalidateQueries({ queryKey })),
        );
      }
      // Gallery ticks once the event is saved as public (the database allows them for public events only).
      if (singleEvent && audience === "public")
        for (const item of ordered)
          if (item.kind === "image" && item.media && !!item.inGallery !== !!item.media.in_gallery) {
            await setGallery({ data: { id: item.media.id, inGallery: !!item.inGallery } });
            item.media.in_gallery = !!item.inGallery;
          }
      // The map postcode: saved (and geocoded on the server) only when it changed; an online event drops it.
      // An empty field takes the postcode written in the address.
      const wantedPostcode =
        normalisedPostcode || (withPostcode && !locationTba ? (findPostcode(location) ?? "") : "");
      if (wantedPostcode !== (event?.postcode ?? "") && (withPostcode || event?.postcode)) {
        const placed = await savePostcode({ data: { eventId: id, postcode: wantedPostcode } });
        if (!placed.located) toast.error(t("events.mapLocation.postcodeNotLocated"));
      }
      // A pin the organiser dragged (after the postcode, which would otherwise replace it).
      if (withPostcode && !locationTba && pinMoved && pin) {
        await savePin({ data: { eventId: id, latitude: pin.latitude, longitude: pin.longitude } });
        setPinMoved(false);
      }
      // Capacity or time changes can promote the waitlist or change registration rules: refresh those too.
      await Promise.all([
        refreshEventLists(qc),
        ...["event", "registration-summary", "registrations", "my-registrations"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      ]);
      toast.success(t("events.saved"));
      // A public event that was not live before: "Your event is live", with the share options (EventLiveDialog).
      const live = { ...data, id };
      const wasLive = event?.status === "published" && event.audience === "public";
      if (!wasLive && isShareable(live) && !eventTimeState(live).past) setLiveEvent(live);
      onSaved(id);
    } catch (e) {
      setError(id ? `${t("events.partialError")} ${translateError(e)}` : translateError(e));
    } finally {
      setBusy(false);
    }
  }
  function field(
    label: string,
    testId: string,
    value: string,
    setter: (value: string) => void,
    type = "text",
    required = false,
  ) {
    return (
      <div className="space-y-1.5">
        <Label htmlFor={testId}>
          {label}
          {required && " *"}
        </Label>
        <Input
          id={testId}
          data-testid={testId}
          type={type}
          value={value}
          onChange={(e) => setter(e.target.value)}
          aria-required={required}
          aria-invalid={!!fieldErrors[testId.replace("event-form-", "")]}
          aria-describedby={
            fieldErrors[testId.replace("event-form-", "")] ? `${testId}-error` : undefined
          }
          disabled={busy}
          className="min-w-0 h-11"
          {...(type === "number" ? { min: 1, step: 1, placeholder: t("events.unlimited") } : {})}
          {...(testId === "event-form-title" || testId === "event-form-organizer"
            ? { maxLength: 200 }
            : {})}
        />
        {fieldError(testId.replace("event-form-", ""))}
      </div>
    );
  }
  /** Timed Start/End: date input + quarter-hour time list side by side (also at 375px). */
  function dateTime(
    key: "start" | "end",
    day: string,
    time: string,
    setter: (day: string, time: string) => void,
  ) {
    return (
      <DateTimeField
        testIdPrefix={`event-form-${key}`}
        legend={t(`events.${key}`)}
        dateLabel={t(`events.${key}DateLabel`)}
        timeLabel={t(`events.${key}Time`)}
        placeholder={t("events.timePlaceholder")}
        day={day}
        time={time}
        onChange={setter}
        required
        disabled={busy}
        errorId={fieldErrors[key] ? `event-form-${key}-error` : undefined}
        error={fieldError(key)}
      />
    );
  }
  function dateField(
    key: "start-date" | "end-date",
    label: string,
    value: string,
    setter: (value: string) => void,
    required: boolean,
  ) {
    return (
      <DateField
        testId={`event-form-${key}`}
        label={label}
        value={value}
        onChange={setter}
        required={required}
        disabled={busy}
        errorId={fieldErrors[key] ? `event-form-${key}-error` : undefined}
        error={fieldError(key)}
      />
    );
  }
  const section = (name: Section, children: ReactNode) => (
    <FormSection
      name={name}
      title={t(`events.sections.${name}`)}
      open={!!open[name]}
      onToggle={() => toggle(name)}
    >
      {children}
    </FormSection>
  );
  return (
    <EventDialog
      open
      onClose={() => {
        if (!busy && !preparing) onClose();
      }}
      title={t(event ? "events.edit" : copy ? "events.duplicateTitle" : "events.create")}
    >
      <form
        ref={formRef}
        noValidate
        data-testid="event-form"
        data-mode={meetingMode ? "meeting" : "event"}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(event?.status === "cancelled" ? "cancelled" : "published");
        }}
      >
        {copy && (
          <p data-testid="event-form-duplicate-note" className="text-sm text-muted-foreground">
            {t("events.duplicateNote")}
          </p>
        )}
        <p className="text-sm text-muted-foreground">{t("events.requiredNote")}</p>
        {field(t("events.titleLabel"), "event-form-title", title, setTitle, "text", true)}
        <div className="space-y-1.5">
          <Label>{t("events.category")} *</Label>
          <Select
            value={category}
            disabled={busy || editingMeeting}
            onValueChange={(v) => {
              const c = categories.find((x) => x === v);
              if (!c) return;
              setCategory(c);
              // Meetings are always timed.
              if (!event && isMeetingEvent({ category: c })) setAllDay(false);
            }}
          >
            <SelectTrigger
              data-testid="event-form-category"
              aria-label={t("events.category")}
              className="h-11"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {categories.map((c) => (
                <SelectItem key={c} value={c} data-testid={`event-form-category-option-${c}`}>
                  {t(`events.categories.${c}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fieldError("category")}
          {meetingMode && (
            <p data-testid="event-form-meeting-hint" className="text-xs text-muted-foreground">
              {t("events.meetingForm.hint")}
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {!meetingMode && (
            <div className="flex min-h-11 items-center gap-3 sm:col-span-2">
              <Switch
                id="event-form-all-day"
                data-testid="event-form-all-day"
                checked={allDay}
                disabled={busy}
                onCheckedChange={setAllDay}
              />
              <Label htmlFor="event-form-all-day">{t("events.allDay")}</Label>
            </div>
          )}
          {allDay && !meetingMode ? (
            <>
              {dateField("start-date", t("events.startDate"), startDate, setStartDate, true)}
              {dateField("end-date", t("events.endDate"), endDate, setEndDate, false)}
            </>
          ) : (
            <>
              {dateTime("start", startDay, startTime, setStart)}
              {dateTime("end", endDay, endTime, setEnd)}
            </>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>{t("events.locationType")} *</Label>
          <Select
            value={locationType}
            disabled={busy}
            onValueChange={(v) => setLocationType(v === "online" ? "online" : "in_person")}
          >
            <SelectTrigger
              data-testid="event-form-location-type"
              aria-label={t("events.locationType")}
              className="h-11"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="in_person">{t("events.inPerson")}</SelectItem>
              <SelectItem value="online">{t("events.online")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {/* The online link is required when online (optional for a meeting), so it sits with the place, never in a
            collapsed section. */}
        {locationType === "online" ? (
          <div className="space-y-1">
            {field(
              meetingMode
                ? `${t("events.onlineUrl")} ${t("meetings.form.optional")}`
                : t("events.onlineUrl"),
              "event-form-online-url",
              onlineUrl,
              setOnlineUrl,
              "url",
              !meetingMode,
            )}
            <p className="text-xs text-muted-foreground">{t("events.onlineUrlHint")}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {!(singleEvent && locationTba) && (
              <VenueSearch branchId={branch || null} disabled={busy} onPick={pickPlace} />
            )}
            <div className="space-y-1.5">
              <Label htmlFor="event-form-location">
                {t("events.venueName")}
                {meetingMode
                  ? ` ${t("meetings.form.optional")}`
                  : !(singleEvent && locationTba) && " *"}
              </Label>
              <Input
                id="event-form-location"
                data-testid="event-form-location"
                value={singleEvent && locationTba ? "" : venueName}
                onChange={(e) => setVenueName(e.target.value)}
                aria-required={!meetingMode && !(singleEvent && locationTba)}
                aria-invalid={!!fieldErrors["location"]}
                aria-describedby={fieldErrors["location"] ? "event-form-location-error" : undefined}
                disabled={busy || (singleEvent && locationTba)}
                placeholder={singleEvent && locationTba ? t("events.locationTba") : undefined}
                className="h-11 min-w-0"
              />
              {fieldError("location")}
            </div>
            {!(singleEvent && locationTba) && (
              <div className="space-y-1.5">
                <Label htmlFor="event-form-address">{t("events.address")}</Label>
                <Input
                  id="event-form-address"
                  data-testid="event-form-address"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  disabled={busy}
                  className="h-11 min-w-0"
                />
                <p className="text-xs text-muted-foreground">{t("events.addressHint")}</p>
              </div>
            )}
            {singleEvent && !meetingMode && (
              <div className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id="event-form-location-tba"
                  data-testid="event-form-location-tba"
                  checked={locationTba}
                  disabled={busy}
                  onCheckedChange={(v) => {
                    setLocationTba(v === true);
                    if (v === true) setLocation("");
                  }}
                />
                <Label htmlFor="event-form-location-tba">{t("events.locationTbaOption")}</Label>
              </div>
            )}
          </div>
        )}
        {director && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("events.scope")} *</Label>
              <Select
                value={scope}
                disabled={busy}
                onValueChange={(v) => {
                  setScope(v === "region" ? "region" : "branch");
                  setInvitees([]);
                }}
              >
                <SelectTrigger
                  data-testid="event-form-scope"
                  aria-label={t("events.scope")}
                  className="h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="branch">{t("events.branch")}</SelectItem>
                  <SelectItem value="region">{t("events.region")}</SelectItem>
                </SelectContent>
              </Select>
              {fieldError("scope")}
            </div>
            {scope === "branch" ? (
              <div className="space-y-1.5">
                <Label>{t("events.branch")} *</Label>
                <Select
                  value={branch}
                  onValueChange={(v) => {
                    setBranch(v);
                    setInvitees([]);
                  }}
                  disabled={busy || branches.isLoading}
                >
                  <SelectTrigger
                    data-testid="event-form-branch"
                    aria-label={t("events.branch")}
                    className="h-11"
                  >
                    <SelectValue placeholder={t("auth.chooseBranch")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(branches.data ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldError("branch")}
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label>{t("events.region")} *</Label>
                <p className="flex min-h-11 items-center text-sm">
                  {profile?.branches?.regions?.name ?? t("events.region")}
                </p>
              </div>
            )}
          </div>
        )}
        {branches.isError && (
          <p role="alert" className="text-sm text-destructive">
            {t("errors.branchesLoad")}
          </p>
        )}
        {meetingMode && (
          <MeetingAudienceField
            testId="event-form-meeting"
            value={meetingAudience}
            onChange={setMeetingAudience}
            coreAllowed={coreAllowed}
            branch={meetingScope.scope === "branch"}
            disabled={busy}
            error={fieldErrors["meeting-audience"] ? t(fieldErrors["meeting-audience"]) : undefined}
          />
        )}
        {meetingMode && meetingRule && (
          <div className="min-w-0 space-y-1">
            <MeetingAudienceReach
              testId="event-form-meeting-reach"
              branchId={meetingScope.branch_id}
              branchName={
                (branches.data ?? []).find((b) => b.id === meetingScope.branch_id)?.name ??
                profile?.branches?.name ??
                null
              }
              audience={meetingRule}
              verb="invite"
            />
            {invitees.length > 0 && (
              <p
                className="text-xs text-muted-foreground"
                data-testid="event-form-invitees-kept"
                data-count={invitees.length}
              >
                {t("meetings.reach.kept", { count: invitees.length })}
              </p>
            )}
          </div>
        )}
        {meetingMode && !meetingRule && (
          <PeopleCombobox
            testId="event-form-invitees"
            label={t("events.meetingForm.invitees")}
            people={
              meetingScope.scope === "branch" && meetingAudience === "core"
                ? (people.data ?? []).filter((p) => p.core_ok === true || invitees.includes(p.id))
                : (people.data ?? [])
            }
            selected={invitees}
            onChange={setInvitees}
            disabled={busy}
            loading={people.isLoading}
            emptyText={
              meetingScopeReady ? t("events.meetingForm.noPeople") : t("events.meetingForm.noScope")
            }
          />
        )}
        {meetingMode && !meetingRule && invitees.length === 0 && (
          <p className="text-xs text-muted-foreground" data-testid="event-form-invitees-none">
            {t("meetings.inviteesNone")}
          </p>
        )}
        {meetingMode && (
          <MeetingGuestsField
            testId="event-form-guests"
            value={meetingGuests}
            onChange={setMeetingGuests}
            disabled={busy}
          />
        )}
        <div className="space-y-0">
          {section(
            "description",
            <>
              <div className="space-y-1.5">
                <Label htmlFor="event-form-description">{t("events.description")}</Label>
                <Textarea
                  id="event-form-description"
                  data-testid="event-form-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={busy}
                  rows={3}
                />
              </div>
              {!meetingMode &&
                field(
                  t("events.organizer"),
                  "event-form-organizer",
                  organizer,
                  setOrganizer,
                  "text",
                )}
            </>,
          )}
          {!meetingMode &&
            singleEvent &&
            locationType === "in_person" &&
            section(
              "location",
              <div className="space-y-1">
                {field(
                  t("events.mapLocation.postcode"),
                  "event-form-postcode",
                  postcode,
                  setPostcode,
                )}
                <p className="text-xs text-muted-foreground">
                  {t("events.mapLocation.postcodeHelp")}
                </p>
                {pinEligible && addressPostcode && (
                  <p data-testid="event-form-pin-from-address" className="text-xs">
                    {t("events.pin.fromAddress", { postcode: addressPostcode })}
                  </p>
                )}
                {pinEligible && pinMissing && !pin && (
                  <p
                    data-testid="event-form-pin-not-found"
                    className="text-xs text-muted-foreground"
                  >
                    {t("events.pin.notFound")}
                  </p>
                )}
                {/* Leaflet loads once the section is open. */}
                {pinEligible && pin && open["location"] && (
                  <div className="space-y-1.5 pt-2">
                    <Label>{t("events.pin.title")}</Label>
                    <div
                      data-testid="event-form-pin-map"
                      data-moved={pinMoved ? "true" : undefined}
                      className="h-56 overflow-hidden rounded-lg border bg-muted"
                    >
                      <Suspense fallback={null}>
                        <EventVenueMap
                          point={pin}
                          label={location.trim() || title}
                          onMove={(p) => {
                            setPin(p);
                            setPinMoved(true);
                          }}
                        />
                      </Suspense>
                    </div>
                    <p className="text-xs text-muted-foreground">{t("events.pin.help")}</p>
                  </div>
                )}
              </div>,
            )}
          {!meetingMode &&
            section(
              "registration",
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  {field(
                    t("events.capacity"),
                    "event-form-capacity",
                    capacity,
                    setCapacity,
                    "number",
                  )}
                  <p className="text-xs text-muted-foreground">{t("registrations.capacityHint")}</p>
                </div>
                <div className="flex min-h-11 items-center gap-3">
                  <Switch
                    id="event-form-registration-enabled"
                    data-testid="event-form-registration-enabled"
                    checked={registrationEnabled}
                    disabled={busy}
                    onCheckedChange={setRegistrationEnabled}
                  />
                  <Label htmlFor="event-form-registration-enabled">{t("registrations.open")}</Label>
                </div>
                {singleEvent && registrationEnabled && (
                  <div className="space-y-1">
                    <Label htmlFor="event-form-max-places">{t("events.maxPlaces")}</Label>
                    <Input
                      id="event-form-max-places"
                      data-testid="event-form-max-places"
                      type="number"
                      min={1}
                      max={10}
                      step={1}
                      value={maxPlaces}
                      onChange={(e) => setMaxPlaces(e.target.value)}
                      aria-invalid={!!fieldErrors["max-places"]}
                      aria-describedby={
                        fieldErrors["max-places"] ? "event-form-max-places-error" : undefined
                      }
                      disabled={busy}
                      className="h-11 min-w-0"
                    />
                    <p className="text-xs text-muted-foreground">{t("events.maxPlacesHint")}</p>
                    {fieldError("max-places")}
                  </div>
                )}
              </div>,
            )}
          {!meetingMode &&
            section(
              "tickets",
              <>
                <TicketTypesEditor
                  value={ticketTypes}
                  onChange={(next) => {
                    setTicketTypes(next);
                    if (Object.keys(ticketErrors).length) setTicketErrors(ticketDraftErrors(next));
                  }}
                  collectNames={collectNames}
                  onCollectNamesChange={setCollectNames}
                  errors={ticketErrors}
                  disabled={busy || !ticketsReady}
                  maxPlaces={singleEvent ? Number(maxPlaces) || 1 : (event?.max_places ?? 1)}
                  series={seriesTickets}
                />
                {fieldError("tickets")}
              </>,
            )}
          {!meetingMode &&
            section(
              "questions",
              <>
                <QuestionBuilder
                  value={questions}
                  onChange={(next) => {
                    setQuestions(next);
                    if (Object.keys(questionErrors).length) setQuestionErrors(draftErrors(next));
                  }}
                  errors={questionErrors}
                  disabled={busy || !questionsReady}
                  eventId={event?.id ?? null}
                />
                {fieldError("questions")}
              </>,
            )}
          {!meetingMode &&
            section(
              "audience",
              <>
                {nc && (
                  <div className="space-y-1.5">
                    <Label>{t("events.scope")}</Label>
                    <p
                      data-testid="event-form-scope-national"
                      className="flex min-h-11 items-center text-sm"
                    >
                      {t("events.national")}
                    </p>
                  </div>
                )}
                {!director && !nc && (
                  <div className="space-y-1.5">
                    <Label htmlFor="event-form-branch">{t("events.branch")} *</Label>
                    <Input
                      id="event-form-branch"
                      data-testid="event-form-branch"
                      readOnly
                      aria-readonly
                      value={
                        (branches.data ?? []).find((b) => b.id === branch)?.name ??
                        profile?.branches?.name ??
                        ""
                      }
                      className="h-11 bg-muted"
                    />
                    <p className="text-xs text-muted-foreground">{t("events.branchFixed")}</p>
                    {fieldError("branch")}
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label>{t("events.visibleTo")}</Label>
                  <Select
                    value={audience}
                    disabled={busy}
                    onValueChange={(v) => setAudience(v === "public" ? "public" : "members")}
                  >
                    <SelectTrigger
                      data-testid="event-form-audience"
                      aria-label={t("events.visibleTo")}
                      className="h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="members" data-testid="event-form-audience-option-members">
                        {t("events.audience.members")}
                      </SelectItem>
                      <SelectItem value="public" data-testid="event-form-audience-option-public">
                        {t("events.audience.public")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{t("events.audienceHint")}</p>
                </div>
              </>,
            )}
          {!meetingMode &&
            section(
              "files",
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">{t("events.fileLimits")}</p>
                {audience === "public" && (
                  <p className="text-xs text-muted-foreground">{t("events.coverHint")}</p>
                )}
                <Label
                  htmlFor="event-form-file-input"
                  className="flex min-h-11 items-center gap-2 text-primary"
                >
                  <Upload className="size-4" />
                  {t("events.files")}
                </Label>
                <Input
                  id="event-form-file-input"
                  data-testid="event-form-file-input"
                  type="file"
                  accept={EVENT_FILE_ACCEPT}
                  multiple
                  disabled={busy || preparing || items.length >= MAX_EVENT_FILES}
                  onChange={(e) => {
                    void addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                {scope === "branch" && branch && (
                  <MediaCoverPicker
                    branchId={branch}
                    disabled={busy || preparing || items.length >= MAX_EVENT_FILES}
                    onPick={(file) => addFiles([file], true)}
                  />
                )}
                {fieldError("files")}
                {preparing && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("events.filePreparing")}
                  </p>
                )}
                <ol className="space-y-2">
                  {items.map((item, i) => (
                    <li
                      key={item.key}
                      data-testid="event-form-file-item"
                      data-position={i}
                      className="flex min-w-0 flex-wrap items-center gap-2 border-b py-2"
                    >
                      {(item.preview ?? item.media?.url) && item.kind === "image" ? (
                        <img
                          src={item.preview ?? item.media?.url ?? ""}
                          alt=""
                          className="size-12 rounded-md object-cover"
                        />
                      ) : item.kind !== "image" ? (
                        <FileText className="size-6 text-muted-foreground" />
                      ) : (
                        <Image className="size-6 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 break-all text-xs">
                        {item.name}
                        {i === 0 && item.kind === "image" && (
                          <span className="ml-2 font-semibold text-primary">
                            {t("events.cover")}
                          </span>
                        )}
                      </span>
                      {singleEvent && audience === "public" && item.kind === "image" && (
                        <div className="flex min-h-11 items-center gap-2">
                          <Checkbox
                            id={`event-form-file-gallery-${item.key}`}
                            data-testid="event-form-file-gallery"
                            checked={!!item.inGallery}
                            disabled={busy || preparing}
                            onCheckedChange={(v) => {
                              if (v === true && !canTickGallery(items, i)) {
                                toast.error(t("events.galleryLimit"));
                                return;
                              }
                              setItems((current) =>
                                current.map((x) =>
                                  x.key === item.key ? { ...x, inGallery: v === true } : x,
                                ),
                              );
                            }}
                          />
                          <Label
                            htmlFor={`event-form-file-gallery-${item.key}`}
                            className="text-xs"
                          >
                            {t("events.showInGallery")}
                          </Label>
                        </div>
                      )}
                      <div className="flex shrink-0 gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={busy || preparing || i === 0}
                          aria-label={t("events.moveUp")}
                          title={t("events.moveUp")}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={busy || preparing || i === items.length - 1}
                          aria-label={t("events.moveDown")}
                          title={t("events.moveDown")}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          data-testid="event-form-file-remove"
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={busy || preparing}
                          aria-label={t("events.remove")}
                          title={t("events.remove")}
                          onClick={() => setItems(items.filter((_, index) => index !== i))}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>,
            )}
          {meetingMode
            ? section(
                "repeat",
                <MeetingRepeatFields
                  value={meetingRepeat}
                  onChange={setMeetingRepeat}
                  disabled={busy}
                  error={fieldErrors["meeting-repeat-count"]}
                />,
              )
            : repeatEditable &&
              section(
                "repeat",
                <RepeatFields
                  value={repeat}
                  onChange={setRepeat}
                  start={repeatStart}
                  disabled={busy}
                  errors={fieldErrors}
                />,
              )}
        </div>
        {fileErrors.length > 0 && (
          <ul
            data-testid="event-form-file-errors"
            role="alert"
            className="space-y-1 text-sm text-destructive"
          >
            {fileErrors.map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        )}
        {error && (
          <p data-testid="event-form-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {savedId && error && (
          <Button asChild variant="link">
            <Link to="/events/$id" params={{ id: savedId }}>
              {t("events.openSaved")}
            </Link>
          </Button>
        )}
        <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:justify-end">
          {event?.status !== "cancelled" && !meetingMode && (
            <Button
              data-testid="event-form-save-draft"
              type="button"
              variant="outline"
              disabled={busy || editLoading}
              onClick={() => void submit("draft")}
            >
              {busy ? t("common.saving") : t("events.saveDraft")}
            </Button>
          )}
          <Button data-testid="event-form-publish" type="submit" disabled={busy || editLoading}>
            {busy
              ? t("common.saving")
              : meetingMode
                ? t("events.meetingForm.submit")
                : event?.status === "cancelled"
                  ? t("common.save")
                  : t("events.publish")}
          </Button>
        </div>
      </form>
    </EventDialog>
  );
}
