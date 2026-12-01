import { initializeAnalytics } from "./analytics.js";
// Video registry. Edit it with editor.html (open it in Chrome/Edge) or by hand.
// Fields: id, title, category, meta, video, tone, client, role, year, tools, concept.
import projects from "./projects.json";
// Selected clients shown in the About section. Each entry: name (also the
// logo's alt text) and logo (a file in public/clients/: a greyscale circle,
// square, 240×240 — see EDIT_LOG "Selected clients").
import clients from "./clients.json";

initializeAnalytics();

const modal = document.querySelector(".video-modal");
const player = document.querySelector("[data-player]");
const modalAudioToggle = document.querySelector("[data-modal-audio]");
const videoInfo = document.querySelector("[data-video-info]");
const videoInfoTitle = videoInfo.querySelector("[data-info-title]");
const videoInfoMeta = videoInfo.querySelector("[data-info-meta]");
const videoInfoTools = videoInfo.querySelector("[data-info-tools]");
const videoInfoConcept = videoInfo.querySelector("[data-info-concept]");
const videoInfoCta = videoInfo.querySelector("[data-info-cta]");
const hero = document.querySelector(".hero");
const reelStage = document.querySelector(".reel-stage");
const reelPlayer = document.querySelector(".reel-player");
const reelMedia = document.querySelector(".reel-media");
const reelPlayCursor = document.querySelector(".reel-play-cursor");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
// Phones: About isn't pinned (see the 580px block in styles.css), so its
// scroll timeline is skipped and everything shows at once.
const reelUnpinned = window.matchMedia("(max-width: 580px)");
const thumbnailCache = new Map();

if (window.location.protocol === "file:") {
  console.warn(
    "YouTube embeds may fail when index.html is opened through file:// because the page has no valid web origin. Test through a local server or deployed URL instead."
  );
}

function getVimeoVideoId(videoUrl) {
  return videoUrl.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1];
}

function getYouTubeVideoId(videoUrl) {
  try {
    const url = new URL(videoUrl);
    if (url.hostname === "youtu.be") return url.pathname.slice(1).split("/")[0];
    return url.searchParams.get("v") ?? url.pathname.match(/\/(?:embed|shorts)\/([^/?]+)/)?.[1];
  } catch {
    return null;
  }
}

function getVideoProvider(videoUrl) {
  return getYouTubeVideoId(videoUrl) ? "youtube" : "vimeo";
}

function getVimeoThumbnail(videoUrl) {
  const videoId = getVimeoVideoId(videoUrl);
  if (!videoId) return Promise.reject(new Error("Invalid Vimeo video URL"));
  if (thumbnailCache.has(videoId)) return thumbnailCache.get(videoId);

  const vimeoPageUrl = `https://vimeo.com/${videoId}`;
  const oEmbedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(vimeoPageUrl)}&width=1280`;
  const thumbnailRequest = fetch(oEmbedUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`Vimeo oEmbed request failed: ${response.status}`);
      return response.json();
    })
    .then((data) => {
      if (!data.thumbnail_url) throw new Error("Vimeo thumbnail is unavailable");
      return data.thumbnail_url;
    });

  thumbnailCache.set(videoId, thumbnailRequest);
  return thumbnailRequest;
}

function getProjectThumbnail(videoUrl) {
  if (getVideoProvider(videoUrl) === "youtube") {
    const videoId = getYouTubeVideoId(videoUrl);
    return Promise.resolve({
      url: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      fallback: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    });
  }

  return getVimeoThumbnail(videoUrl).then((url) => ({ url }));
}

function getVideoEmbedUrl(videoUrl) {
  if (getVideoProvider(videoUrl) === "youtube") {
    const videoId = getYouTubeVideoId(videoUrl);
    const parameters = new URLSearchParams({
      autoplay: "1",
      playsinline: "1",
      rel: "0",
    });
    const pageOrigin = window.location.origin;
    if (pageOrigin && pageOrigin !== "null") parameters.set("origin", pageOrigin);
    return `https://www.youtube-nocookie.com/embed/${videoId}?${parameters.toString()}`;
  }

  const videoId = getVimeoVideoId(videoUrl);
  return `https://player.vimeo.com/video/${videoId}?autoplay=1&title=0&byline=0&portrait=0`;
}

// Sets a project's thumbnail on an <img>, falling back to YouTube's smaller
// image when maxresdefault does not exist; calls onFail if none can be found.
function applyThumbnail(image, project, onFail) {
  getProjectThumbnail(project.video)
    .then(({ url, fallback }) => {
      if (fallback) {
        image.addEventListener(
          "error",
          () => {
            image.src = fallback;
          },
          { once: true }
        );
      }
      image.src = url;
    })
    .catch(onFail);
}

function projectCard(project) {
  const button = document.createElement("button");
  button.className = `project-card tone-${project.tone}`;
  button.type = "button";
  button.dataset.video = project.id;
  button.setAttribute("aria-label", `Play ${project.title}`);
  button.innerHTML = `
    <span class="project-visual" aria-hidden="true">
      <img class="project-thumbnail" alt="" loading="lazy" decoding="async" />
      <svg class="project-play-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 5 20 12 8 19Z"></path>
      </svg>
    </span>
  `;

  const thumbnail = button.querySelector(".project-thumbnail");
  applyThumbnail(thumbnail, project, () => thumbnail.remove());

  return button;
}

/* ---------------------------------------------------------------------------
   Unified video showcase
   Every work category renders the same component: one ambient featured player
   with an audio toggle, plus a finite click-to-play rail of the remaining
   videos. Categories differ only in markup modifiers and CSS, never here.
   --------------------------------------------------------------------------- */

// Both providers are driven the same way: an autoplaying, looping, chrome-less
// embed whose src is rebuilt to flip the mute flag. Reloading the src keeps the
// providers' own reliable autoplay path instead of layering a player SDK on top.
function getFeatureEmbedUrl(videoUrl, isMuted) {
  if (getVideoProvider(videoUrl) === "youtube") {
    const videoId = getYouTubeVideoId(videoUrl);
    const parameters = new URLSearchParams({
      autoplay: "1",
      mute: isMuted ? "1" : "0",
      // YouTube only loops a single video when it is its own one-item playlist.
      loop: "1",
      playlist: videoId,
      controls: "0",
      disablekb: "1",
      modestbranding: "1",
      iv_load_policy: "3",
      playsinline: "1",
      rel: "0",
      // Lets setPlayerMuted() unmute the live player when it is expanded.
      enablejsapi: "1",
    });
    const pageOrigin = window.location.origin;
    if (pageOrigin && pageOrigin !== "null") parameters.set("origin", pageOrigin);
    return `https://www.youtube-nocookie.com/embed/${videoId}?${parameters.toString()}`;
  }

  const videoId = getVimeoVideoId(videoUrl);
  const parameters = new URLSearchParams({
    background: "1",
    autoplay: "1",
    loop: "1",
    muted: isMuted ? "1" : "0",
    autopause: "0",
    playsinline: "1",
    quality: "1080p",
    title: "0",
    byline: "0",
    portrait: "0",
  });
  return `https://player.vimeo.com/video/${videoId}?${parameters.toString()}`;
}

/* ---------------------------------------------------------------------------
   Ambient players load only near the viewport
   The featured players and every Short autoplay and loop, but only while they
   are on (or about to come on) screen. Off screen, the iframe is removed, which
   stops playback and network use; a thumbnail poster covers the gap while the
   next iframe loads. The iframe is replaced, never re-pointed: changing an
   iframe's src adds a browser-history entry, so scrolling would otherwise break
   the Back button. Leaving the screen also turns that player's audio back off.

   Where pre-warming is on (see "Player pre-warming" below), a player that
   leaves the screen is paused instead of removed, so it keeps its buffer and
   resumes where it stopped; the lazy behaviour above stays as the fallback.
   --------------------------------------------------------------------------- */

const ambientPlayers = new Map(); // container element -> project
const posterTimers = new WeakMap();
// Time from the iframe's load event to the provider actually painting frames.
const POSTER_FADE_DELAY = 700;

function createAmbientFrame(project, isMuted) {
  const isYouTube = getVideoProvider(project.video) === "youtube";
  const frame = document.createElement("iframe");
  frame.title = project.title;
  frame.allow = isYouTube
    ? "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
    : "autoplay; encrypted-media; fullscreen; picture-in-picture";
  if (isYouTube) frame.referrerPolicy = "strict-origin-when-cross-origin";
  frame.setAttribute("allowfullscreen", "");
  frame.setAttribute("tabindex", "-1");
  // Vimeo background embeds are muted, inline, autoplaying and looping;
  // autopause=0 lets several of them play at once.
  frame.src = getFeatureEmbedUrl(project.video, isMuted);
  return frame;
}

// Mutes or unmutes a running embed in place through the providers' own
// postMessage interfaces (no SDK), so the clip keeps playing without a reload.
function setPlayerMuted(frame, project, isMuted) {
  const target = frame.contentWindow;
  if (!target) return;
  if (getVideoProvider(project.video) === "youtube") {
    const send = (func, args = []) =>
      target.postMessage(
        JSON.stringify({ event: "command", func, args }),
        "https://www.youtube-nocookie.com"
      );
    if (isMuted) {
      send("mute");
    } else {
      send("unMute");
      send("setVolume", [100]);
    }
    return;
  }
  const send = (method, value) =>
    target.postMessage(JSON.stringify({ method, value }), "https://player.vimeo.com");
  send("setMuted", isMuted);
  send("setVolume", isMuted ? 0 : 1);
}

// Element.moveBefore() moves an iframe without reloading it (Chrome/Edge 133+).
// Elsewhere the modal falls back to building a fresh player.
const canMoveLivePlayer = typeof Element.prototype.moveBefore === "function";

function loadAmbientPlayer(element) {
  if (element.querySelector("iframe")) return;
  const project = ambientPlayers.get(element);
  const frame = createAmbientFrame(project, element.dataset.muted !== "false");
  frame.addEventListener("load", () => {
    window.clearTimeout(posterTimers.get(element));
    posterTimers.set(
      element,
      window.setTimeout(() => element.classList.add("is-playing"), POSTER_FADE_DELAY)
    );
  });
  element.prepend(frame);
  if (keepsPlayers) trackPlayer(element, frame, project);
}

function resetAmbientAudio(element) {
  if (element.dataset.muted !== "false") return;
  element.dataset.muted = "true";
  const toggle = element.querySelector(".feature-audio-toggle");
  if (toggle) updateAudioToggle(toggle, ambientPlayers.get(element), true);
}

function unloadAmbientPlayer(element) {
  window.clearTimeout(posterTimers.get(element));
  element.classList.remove("is-playing");
  const frame = element.querySelector("iframe");
  if (frame) untrackPlayer(frame);
  frame?.remove();
  resetAmbientAudio(element);
}

const onScreenPlayers = new Set();

function showAmbientPlayer(element) {
  onScreenPlayers.add(element);
  if (element.querySelector("iframe")) {
    setPlayerWanted(element, "play");
  } else {
    playerWanted.set(element, "play");
    loadAmbientPlayer(element);
  }
}

function hideAmbientPlayer(element) {
  onScreenPlayers.delete(element);
  const frame = element.querySelector("iframe");
  if (!keepsPlayers || !frame) {
    unloadAmbientPlayer(element);
    return;
  }
  // Pause in place: the buffer and playback position survive for the return.
  if (element.dataset.muted === "false") {
    setPlayerMuted(frame, ambientPlayers.get(element), true);
    resetAmbientAudio(element);
  }
  setPlayerWanted(element, "pause");
}

const ambientObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach(({ target, isIntersecting }) => {
      // While the modal is open the page is scroll-locked; the expanded video
      // owns playback and closeVideo() restores its source player.
      if (modal.open) return;
      if (isIntersecting) showAmbientPlayer(target);
      else hideAmbientPlayer(target);
    });
    if (prewarm.mode === "ahead") enforceLivePlayerCap();
  },
  // Start loading a little before a player scrolls into view.
  { rootMargin: "250px 0px" }
);

/* ---------------------------------------------------------------------------
   Player pre-warming
   The featured players, the showreel and the Shorts are embeds (Vimeo, YouTube),
   so the page cannot fetch "the first N seconds" itself: each player streams
   adaptive segments from signed URLs and decides its own buffer. What the page
   can control is when a player exists and whether it plays. So, once the page
   has finished loading, players that are not on screen yet are created one at
   a time; as soon as one starts it is rewound to 0 and paused, and the next
   one starts only when its buffer reaches WARM_BUFFER_SECONDS (or after
   WARM_TIMEOUT). Paused players keep their buffer, so scrolling to one starts
   it immediately, and scrolling away pauses it where it is.

   Desktop ("all") warms every player in page order. Touch devices ("ahead")
   warm only the next PLAYERS_AHEAD players below the viewport and keep at most
   MAX_LIVE_PLAYERS iframes, dropping the farthest (which then lazy-load again).
   Everything else — iOS/iPadOS, browsers it has not been verified in, Data
   Saver, slow connections — keeps the original lazy loading unchanged.
   Players are driven through the providers' postMessage APIs (no SDK).
   --------------------------------------------------------------------------- */

const WARM_BUFFER_SECONDS = 8;
const WARM_TIMEOUT = 12000;
const WARM_GAP = 400;
const PLAYERS_AHEAD = 2;
const MAX_LIVE_PLAYERS = 4;
const PLAYER_ORIGINS = ["https://player.vimeo.com", "https://www.youtube-nocookie.com"];

function isConstrainedConnection() {
  const connection = navigator.connection;
  if (connection?.saveData) return true;
  if (["slow-2g", "2g", "3g"].includes(connection?.effectiveType)) return true;
  return window.matchMedia("(prefers-reduced-data: reduce)").matches;
}

function getPrewarmMode() {
  const isAppleTouch =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Verified in Chromium only (navigator.userAgentData is Chromium-only).
  if (isAppleTouch || !navigator.userAgentData || isConstrainedConnection()) return "off";
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches ? "all" : "ahead";
}

const prewarm = { mode: getPrewarmMode(), started: false, active: null, timer: 0 };
// Pausing instead of removing is part of the same strategy, so it follows it.
const keepsPlayers = prewarm.mode !== "off";

const trackedPlayers = new Map(); // iframe -> state reported by the player
const playerWanted = new WeakMap(); // container element -> "play" | "pause"

function trackPlayer(element, frame, project) {
  const state = {
    element,
    provider: getVideoProvider(project.video) === "youtube" ? "youtube" : "vimeo",
    heard: false,
    paused: null,
    playing: false,
    attempts: 0,
    time: 0,
    buffered: 0,
    duration: 0,
    lastCommand: 0,
    poll: 0,
    handshake: 0,
  };
  trackedPlayers.set(frame, state);
  if (!playerWanted.has(element)) playerWanted.set(element, "play");
  frame.addEventListener("load", () => {
    if (state.provider === "youtube") {
      // YouTube reports state only after this handshake; retried until it answers.
      let tries = 0;
      const listen = () => {
        if (state.heard || !trackedPlayers.has(frame) || tries++ > 20) return;
        frame.contentWindow?.postMessage(
          JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
          "https://www.youtube-nocookie.com"
        );
        state.handshake = window.setTimeout(listen, 750);
      };
      listen();
    }
    reconcilePlayer(frame, state);
  });
}

function untrackPlayer(frame) {
  const state = trackedPlayers.get(frame);
  if (!state) return;
  window.clearTimeout(state.poll);
  window.clearTimeout(state.handshake);
  trackedPlayers.delete(frame);
  if (prewarm.active?.frame === frame) finishWarmStep();
}

function sendPlayerCommand(frame, state, command, value) {
  const target = frame.contentWindow;
  if (!target) return;
  if (state.provider === "youtube") {
    const func = { play: "playVideo", pause: "pauseVideo", seek: "seekTo" }[command];
    const args = command === "seek" ? [value, true] : [];
    target.postMessage(
      JSON.stringify({ event: "command", func, args }),
      "https://www.youtube-nocookie.com"
    );
    return;
  }
  const message =
    command === "seek"
      ? { method: "setCurrentTime", value }
      : command === "poll"
        ? { method: value }
        : { method: command };
  target.postMessage(JSON.stringify(message), "https://player.vimeo.com");
}

function setPlayerWanted(element, wanted) {
  playerWanted.set(element, wanted);
  const frame = element.querySelector("iframe");
  const state = frame && trackedPlayers.get(frame);
  if (!state) return;
  // Sent at once rather than only when the reported state differs: a player
  // can report "paused" while it is in fact playing (Vimeo, after an unmuted
  // reload), and reconcilePlayer() keeps checking until it really is.
  state.attempts = 0;
  state.lastCommand = performance.now();
  sendPlayerCommand(frame, state, wanted);
  if (state.element.dataset.muted !== "false") {
    setPlayerMuted(frame, ambientPlayers.get(state.element), true);
  }
  reconcilePlayer(frame, state);
}

// Brings the player to the wanted play/pause state. Commands sent before a
// player is ready are dropped by the provider, so this repeats (throttled)
// until the player itself reports the wanted state.
function reconcilePlayer(frame, state) {
  // The expanded modal owns a player it has borrowed (and its audio).
  if (activeLoopingVideo?.movedFrame === frame) return;
  const wantsPause = playerWanted.get(state.element) === "pause";
  const settled = state.paused === wantsPause;
  if (settled) state.attempts = 0;
  // A player that never answers is left alone after ~10 s instead of being
  // messaged forever; any later report or wanted-state change retries.
  const givenUp = state.attempts > 20;
  const now = performance.now();
  if (!settled && !givenUp && now - state.lastCommand > 400) {
    state.lastCommand = now;
    state.attempts += 1;
    sendPlayerCommand(frame, state, wantsPause ? "pause" : "play");
    // A player meant to be silent is told so again with every retry.
    if (state.element.dataset.muted !== "false") {
      setPlayerMuted(frame, ambientPlayers.get(state.element), true);
    }
  }
  // Checked again shortly while unsettled or while this player is being warmed.
  // Vimeo answers questions rather than pushing state, so it is asked here;
  // YouTube pushes its state once the handshake has been answered.
  const warming = prewarm.active?.frame === frame;
  window.clearTimeout(state.poll);
  if ((!settled && !givenUp) || warming) {
    state.poll = window.setTimeout(() => {
      if (!trackedPlayers.has(frame)) return;
      if (state.provider === "vimeo") {
        // getCurrentTime is always asked: a clock that moves is the proof of
        // playing (see readPlayerMessage).
        const questions = warming
          ? ["getPaused", "getCurrentTime", "getBuffered", "getDuration"]
          : ["getPaused", "getCurrentTime"];
        questions.forEach((method) => sendPlayerCommand(frame, state, "poll", method));
      }
      reconcilePlayer(frame, state);
    }, 500);
  }
}

function readPlayerMessage(state, data) {
  state.heard = true;
  if (state.provider === "vimeo") {
    const { method, value, event } = data;
    // Asked in this order, so getPaused's answer arrives just before the
    // time's: "paused" only counts while the clock is not moving.
    if (method === "getPaused") state.reportedPaused = Boolean(value);
    if (method === "getCurrentTime" && typeof value === "number") {
      const advancing = state.heardTime && value !== state.time;
      if (value > 0) state.playing = true;
      state.time = value;
      state.heardTime = true;
      state.paused = advancing ? false : (state.reportedPaused ?? null);
    }
    if (method === "getDuration" && typeof value === "number") state.duration = value;
    if (method === "getBuffered" && Array.isArray(value)) {
      state.buffered = value.reduce((end, range) => Math.max(end, range[1] ?? 0), 0);
    }
    return;
  }
  const info = data.info;
  if (!info || typeof info !== "object") return;
  if (typeof info.currentTime === "number") state.time = info.currentTime;
  if (typeof info.duration === "number" && info.duration > 0) state.duration = info.duration;
  if (typeof info.videoLoadedFraction === "number" && state.duration) {
    state.buffered = info.videoLoadedFraction * state.duration;
  }
  // 1 playing; 2 paused, -1 unstarted, 5 cued all mean "not playing".
  // 3 (buffering) is left out: it occurs both while starting and mid-play.
  if (info.playerState === 1) {
    state.paused = false;
    state.playing = true;
  } else if ([2, -1, 5].includes(info.playerState)) {
    state.paused = true;
  }
}

window.addEventListener("message", (event) => {
  if (!PLAYER_ORIGINS.includes(event.origin)) return;
  for (const [frame, state] of trackedPlayers) {
    if (frame.contentWindow !== event.source) continue;
    let data = event.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || typeof data !== "object") return;
    const before = state.paused;
    readPlayerMessage(state, data);
    if (state.paused !== before) state.attempts = 0; // its state moved: retry
    if (prewarm.active?.frame === frame) checkWarmStep();
    reconcilePlayer(frame, state);
    return;
  }
});

function playerOrder() {
  return [...ambientPlayers.keys()]
    .filter((element) => element.isConnected)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

// How far a player is from being seen: rows below the viewport, plus Shorts
// that sit beyond the edge of their horizontal rail.
function distanceAhead(element) {
  const rect = element.getBoundingClientRect();
  const below = Math.max(0, rect.top - window.innerHeight);
  const aside = Math.max(0, rect.left - window.innerWidth, -rect.right);
  return { passed: rect.bottom < 0, distance: below + aside };
}

function nextPlayerToWarm() {
  const waiting = (element) =>
    !element.querySelector("iframe") && !onScreenPlayers.has(element);
  if (prewarm.mode === "all") return playerOrder().find(waiting) ?? null;

  const ahead = playerOrder()
    .filter((element) => !onScreenPlayers.has(element))
    .map((element) => ({ element, ...distanceAhead(element) }))
    .filter(({ passed }) => !passed)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, PLAYERS_AHEAD);
  return ahead.find(({ element }) => waiting(element))?.element ?? null;
}

function canWarmNow() {
  return (
    prewarm.started &&
    prewarm.mode !== "off" &&
    !prewarm.active &&
    !document.hidden &&
    !modal.open &&
    !isConstrainedConnection()
  );
}

function scheduleWarmStep(delay = WARM_GAP) {
  window.clearTimeout(prewarm.timer);
  prewarm.timer = window.setTimeout(() => {
    const idle = window.requestIdleCallback ?? ((callback) => window.setTimeout(callback, 1));
    idle(warmNextPlayer, { timeout: 1500 });
  }, delay);
}

function warmNextPlayer() {
  if (!canWarmNow()) return;
  const element = nextPlayerToWarm();
  if (!element) return;
  // Autoplay is left to start on the provider's own path, then paused below.
  playerWanted.set(element, "play");
  loadAmbientPlayer(element);
  const frame = element.querySelector("iframe");
  if (!frame) return;
  prewarm.active = {
    element,
    frame,
    rewound: false,
    deadline: window.setTimeout(finishWarmStep, WARM_TIMEOUT),
  };
  if (prewarm.mode === "ahead") enforceLivePlayerCap();
}

// Called on every report from the player being warmed.
function checkWarmStep() {
  const active = prewarm.active;
  const state = active && trackedPlayers.get(active.frame);
  if (!state) return;
  // Autoplay has really started (frames advancing): back to the first frame.
  // Pausing any earlier can cancel the provider's autoplay before it buffers.
  // The player keeps filling its buffer while paused.
  if (!active.rewound && state.playing) {
    active.rewound = true;
    if (!onScreenPlayers.has(active.element)) {
      playerWanted.set(active.element, "pause");
      sendPlayerCommand(active.frame, state, "pause");
      sendPlayerCommand(active.frame, state, "seek", 0);
      state.lastCommand = performance.now();
    }
  }
  const target = state.duration
    ? Math.min(WARM_BUFFER_SECONDS, state.duration - 0.5)
    : WARM_BUFFER_SECONDS;
  if (active.rewound && state.buffered >= target) finishWarmStep();
}

function finishWarmStep() {
  const active = prewarm.active;
  if (!active) return;
  window.clearTimeout(active.deadline);
  prewarm.active = null;
  // Timed out before playing: it must not start later while off screen.
  if (!active.rewound && !onScreenPlayers.has(active.element)) {
    setPlayerWanted(active.element, "pause");
  }
  scheduleWarmStep();
}

// Touch devices only: the farthest paused players are dropped back to the
// lazy-loading state so at most MAX_LIVE_PLAYERS iframes exist.
function enforceLivePlayerCap() {
  const live = playerOrder().filter((element) => element.querySelector("iframe"));
  if (live.length <= MAX_LIVE_PLAYERS) return;
  live
    .filter(
      (element) =>
        !onScreenPlayers.has(element) &&
        prewarm.active?.element !== element &&
        activeLoopingVideo?.sourceElement !== element
    )
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const distance = Math.max(rect.top - window.innerHeight, -rect.bottom, 0) +
        Math.max(0, rect.left - window.innerWidth, -rect.right);
      return { element, distance };
    })
    .sort((a, b) => b.distance - a.distance)
    .slice(0, live.length - MAX_LIVE_PLAYERS)
    .forEach(({ element }) => unloadAmbientPlayer(element));
}

if (prewarm.mode !== "off") {
  const start = () => {
    prewarm.started = true;
    scheduleWarmStep(1000);
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleWarmStep();
  });
  if (prewarm.mode === "ahead") {
    let scrollTimer = 0;
    const onScroll = () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => scheduleWarmStep(0), 250);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    document
      .querySelectorAll(".shorts-video-list")
      .forEach((list) => list.addEventListener("scroll", onScroll, { passive: true }));
  }
}

function registerAmbientPlayer(element, project) {
  ambientPlayers.set(element, project);
  element.classList.add("ambient-player");
  element.dataset.muted = "true";

  const poster = document.createElement("img");
  poster.className = "ambient-poster";
  poster.alt = "";
  poster.decoding = "async";
  poster.setAttribute("aria-hidden", "true");
  applyThumbnail(poster, project, () => poster.remove());
  element.prepend(poster);

  ambientObserver.observe(element);
}

function initializeFeature(featureElement) {
  const project = projects.find((item) => item.id === featureElement.dataset.feature);
  if (!project) return;

  registerAmbientPlayer(featureElement, project);

  // The featured project can change (thumbnail selector), so the
  // handlers read the current one from ambientPlayers at click time.
  const expandTrigger = document.createElement("button");
  expandTrigger.className = "video-expand-trigger";
  expandTrigger.type = "button";
  expandTrigger.setAttribute("aria-label", `Expand ${project.title}`);
  expandTrigger.addEventListener("click", () =>
    openLoopingVideo(ambientPlayers.get(featureElement), featureElement)
  );
  featureElement.append(expandTrigger);

  const toggle = featureElement.querySelector(".feature-audio-toggle");
  if (!toggle) return;
  toggle.addEventListener("click", () => {
    const isMuted = featureElement.dataset.muted !== "false";
    updateAmbientVideoSource(featureElement, ambientPlayers.get(featureElement), !isMuted);
  });
}

document.querySelectorAll(".showcase-feature").forEach(initializeFeature);

/* ---------------------------------------------------------------------------
   Showcase thumbnail selector (Brand & Commercial, Films & Documentary)
   Three compact thumbnails under the featured player switch which project it
   plays. Switching reuses the ambient-player system above (no second autoplay
   path): the new poster fades in over the running video, the old iframe is
   unloaded, the featured element is re-pointed at the new project, and — if
   the player was live, i.e. on screen — the new iframe loads behind that
   poster, which fades out once it is playing. The viewport observer keeps
   handling play/pause from then on.
   --------------------------------------------------------------------------- */

// Matches the .is-switch-cover opacity transition in styles.css.
const FEATURE_SWITCH_FADE = 420;
const switchCovers = new WeakMap(); // featured element -> pending switch

function switchFeatureProject(featureElement, project) {
  if (ambientPlayers.get(featureElement) === project) return;

  // A newer click supersedes a switch that is still fading in.
  const pending = switchCovers.get(featureElement);
  if (pending) {
    window.clearTimeout(pending.timer);
    pending.cover.remove();
  }

  const cover = document.createElement("img");
  cover.className = "ambient-poster is-switch-cover";
  cover.alt = "";
  cover.decoding = "async";
  cover.setAttribute("aria-hidden", "true");
  const oldPoster = featureElement.querySelector(".ambient-poster:not(.is-switch-cover)");
  if (oldPoster) oldPoster.after(cover);
  else featureElement.prepend(cover);

  const state = { cover, timer: 0 };
  switchCovers.set(featureElement, state);

  function commit() {
    if (switchCovers.get(featureElement) !== state) return;
    switchCovers.delete(featureElement);
    // Live means on screen: with pre-warming, off-screen players keep iframes.
    const wasLive = keepsPlayers
      ? onScreenPlayers.has(featureElement)
      : Boolean(featureElement.querySelector("iframe"));

    // Same unload path as scrolling away: removes the iframe and resets audio.
    unloadAmbientPlayer(featureElement);
    ambientPlayers.set(featureElement, project);
    oldPoster?.remove();
    cover.classList.remove("is-switch-cover", "is-shown"); // now the poster

    featureElement
      .querySelector(".video-expand-trigger")
      ?.setAttribute("aria-label", `Expand ${project.title}`);
    const toggle = featureElement.querySelector(".feature-audio-toggle");
    if (toggle) updateAudioToggle(toggle, project, true);

    if (wasLive) {
      playerWanted.set(featureElement, "play");
      loadAmbientPlayer(featureElement);
    } else if (keepsPlayers) {
      scheduleWarmStep();
    }
  }

  function reveal() {
    if (switchCovers.get(featureElement) !== state || state.revealed) return;
    state.revealed = true;
    window.clearTimeout(state.timer);
    cover.classList.add("is-shown");
    state.timer = window.setTimeout(commit, reducedMotion.matches ? 0 : FEATURE_SWITCH_FADE);
  }

  // Fade in only once the new poster has decoded, so nothing flashes; if no
  // thumbnail can be found, switch straight away. The timer is a safety net
  // for an image that never loads, so a click can never leave a switch stuck.
  cover.addEventListener("load", () => requestAnimationFrame(reveal), { once: true });
  state.timer = window.setTimeout(reveal, 1500);
  applyThumbnail(cover, project, () => {
    cover.remove();
    commit();
  });
}

function formatSelectorIndex(index) {
  return String(index + 1).padStart(2, "0");
}

function initializeShowcaseSelector(selector) {
  const showcase = selector.closest(".video-showcase");
  const featureElement = showcase?.querySelector(".showcase-feature");
  if (!featureElement || !ambientPlayers.has(featureElement)) return;

  // Every project in the category gets a thumbnail (Films has four since the
  // Macaulay Culkin piece moved there).
  const items = projects.filter((project) => project.category === selector.dataset.category);
  if (!items.length) return;

  const caption = showcase.querySelector(".selector-caption");
  const captionTitle = caption?.querySelector(".selector-caption-title");
  const captionMeta = caption?.querySelector(".selector-caption-meta");
  const counter = caption?.querySelector(".selector-counter");
  let activeIndex = Math.max(
    0,
    items.findIndex((project) => project.id === ambientPlayers.get(featureElement).id)
  );
  let captionTimer = 0;

  function renderCaption(project, index) {
    if (!caption) return;
    captionTitle.textContent = project.title;
    captionMeta.textContent = [project.meta || project.category, project.year]
      .filter(Boolean)
      .join(" · ");
    counter.innerHTML = `<span>${formatSelectorIndex(index)}</span> / ${formatSelectorIndex(
      items.length - 1
    )}`;
  }

  // Thumbnails use data-project, not data-video: the global [data-video]
  // click handler would otherwise open the modal instead of switching.
  const buttons = items.map((project, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "selector-thumb";
    button.dataset.project = project.id;
    button.title = project.title;
    button.setAttribute("aria-label", `Play ${project.title}`);
    button.innerHTML = `
      <span class="selector-thumb-media">
        <img class="selector-thumb-image" alt="" loading="lazy" decoding="async" />
        <svg class="selector-thumb-play" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 5 20 12 8 19Z"></path>
        </svg>
      </span>
    `;
    const image = button.querySelector(".selector-thumb-image");
    applyThumbnail(image, project, () => image.remove());
    button.addEventListener("click", () => select(index));
    selector.append(button);
    return button;
  });

  function updateButtons() {
    buttons.forEach((button, index) => {
      const isActive = index === activeIndex;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", String(isActive));
      button.tabIndex = isActive ? 0 : -1;
    });
  }

  function select(index, { focus = false } = {}) {
    if (focus) buttons[index].focus();
    if (index === activeIndex) return;
    activeIndex = index;
    updateButtons();
    switchFeatureProject(featureElement, items[index]);

    if (!caption || reducedMotion.matches) {
      renderCaption(items[index], index);
      return;
    }
    window.clearTimeout(captionTimer);
    caption.classList.add("is-swapping");
    captionTimer = window.setTimeout(() => {
      renderCaption(items[activeIndex], activeIndex);
      caption.classList.remove("is-swapping");
    }, 220);
  }

  // Roving focus: arrow keys / Home / End move between thumbnails and select.
  selector.addEventListener("keydown", (event) => {
    const steps = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next = null;
    if (event.key in steps) next = (activeIndex + steps[event.key] + items.length) % items.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    select(next, { focus: true });
  });

  updateButtons();
  renderCaption(items[activeIndex], activeIndex);
}

document.querySelectorAll(".showcase-selector").forEach(initializeShowcaseSelector);

// The About showreel is an ambient player too: thumbnail poster while it loads,
// and the same live-iframe hand-off into the modal when clicked (openShowreel).
const showreelProject = projects.find((project) => project.id === "showreel");
if (showreelProject) registerAmbientPlayer(reelMedia, showreelProject);

function shortVideoCard(project) {
  const card = document.createElement("div");
  card.className = `project-card short-video-card tone-${project.tone}`;

  const controls = document.createElement("div");
  controls.className = "showcase-feature-controls";
  const toggle = document.createElement("button");
  toggle.className = "feature-audio-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-pressed", "false");
  toggle.setAttribute("aria-label", `Turn ${project.title} audio on`);
  toggle.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10v4h4l5 4V6l-5 4H4Z"></path>
      <path class="icon-muted" d="m17 9 4 6M21 9l-4 6"></path>
      <path class="icon-waves" d="M16.5 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12"></path>
    </svg>
  `;

  toggle.addEventListener("click", () => {
    const isMuted = card.dataset.muted !== "false";
    updateAmbientVideoSource(card, project, !isMuted);
  });

  const expandTrigger = document.createElement("button");
  expandTrigger.className = "video-expand-trigger";
  expandTrigger.type = "button";
  expandTrigger.setAttribute("aria-label", `Expand ${project.title}`);
  expandTrigger.addEventListener("click", () => openLoopingVideo(project, card));
  controls.append(toggle);
  card.append(expandTrigger, controls);
  registerAmbientPlayer(card, project);

  return card;
}

const shortProjectOrder = ["short-01", "short-04", "short-02", "short-03", "short-05"];

document.querySelectorAll(".shorts-video-list").forEach((list) => {
  shortProjectOrder
    .map((projectId) => projects.find((project) => project.id === projectId))
    .filter(Boolean)
    .forEach((project) => list.append(shortVideoCard(project)));
});

// Desktop only (matches the min-width: 581px CSS block): vertical mouse-wheel
// movement scrolls the Shorts row sideways. The row is row-reverse, so the
// first Short sits on the right and wheeling down moves left toward later
// Shorts. At either end the wheel falls through to normal page scrolling.
// Phones keep their native touch rail; this handler never runs there.
const desktopShorts = window.matchMedia("(min-width: 581px)");

document.querySelectorAll(".shorts-video-list").forEach((list) => {
  list.addEventListener(
    "wheel",
    (event) => {
      if (!desktopShorts.matches) return;
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const maxScroll = list.scrollWidth - list.clientWidth;
      if (maxScroll <= 1) return;

      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientWidth : 1;
      const delta = -event.deltaY * unit;
      // row-reverse overflow: scrollLeft runs from 0 (right end) to -maxScroll.
      const position = list.scrollLeft;
      const atStart = position >= -1 && delta > 0;
      const atEnd = position <= -maxScroll + 1 && delta < 0;
      if (atStart || atEnd) return;

      event.preventDefault();
      list.scrollLeft = Math.max(-maxScroll, Math.min(0, position + delta));
    },
    { passive: false }
  );
});

// The rails are deliberately finite click-to-play strips rather than looping
// carousels: each holds only the two videos left over after the featured one,
// a count at which a cloned infinite loop reads as broken.
document.querySelectorAll(".showcase-secondary").forEach((rail) => {
  const excludedProjectId = rail.dataset.exclude;
  projects
    .filter(
      (project) =>
        project.category === rail.dataset.category && project.id !== excludedProjectId
    )
    .forEach((project) => rail.append(projectCard(project)));
});

document.querySelectorAll(".showcase-secondary-shell").forEach((shell) => {
  const rail = shell.querySelector(".showcase-secondary");
  const previousButton = shell.querySelector(".carousel-arrow--previous");
  const nextButton = shell.querySelector(".carousel-arrow--next");

  function updateArrowState() {
    previousButton.disabled = rail.scrollLeft <= 1;
    nextButton.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1;
  }

  function scrollRail(direction) {
    const card = rail.querySelector(".project-card");
    const gap = parseFloat(getComputedStyle(rail).columnGap) || 0;
    const distance = (card?.getBoundingClientRect().width || rail.clientWidth) + gap;
    rail.scrollBy({
      left: direction * distance,
      behavior: reducedMotion.matches ? "auto" : "smooth",
    });
  }

  previousButton.addEventListener("click", () => scrollRail(-1));
  nextButton.addEventListener("click", () => scrollRail(1));
  rail.addEventListener("scroll", updateArrowState, { passive: true });
  new ResizeObserver(updateArrowState).observe(rail);
  requestAnimationFrame(updateArrowState);
});

let activeLoopingVideo = null;

function updateAudioToggle(toggle, project, isMuted) {
  toggle.setAttribute("aria-pressed", String(!isMuted));
  toggle.setAttribute(
    "aria-label",
    `Turn ${project.title} audio ${isMuted ? "on" : "off"}`
  );
  toggle.classList.toggle("is-audio-on", !isMuted);
}

// Flipping audio rebuilds the player with the new mute flag (see EDIT_LOG §3.2).
// A player that is scrolled away has no iframe; it just picks up the new state
// when it next loads.
function updateAmbientVideoSource(sourceElement, project, isMuted) {
  const wasMuted = sourceElement.dataset.muted !== "false";
  sourceElement.dataset.muted = String(isMuted);
  const toggle = sourceElement.querySelector(".feature-audio-toggle"); // the showreel has none
  if (toggle) updateAudioToggle(toggle, project, isMuted);
  if (wasMuted === isMuted || !sourceElement.querySelector("iframe")) return;

  window.clearTimeout(posterTimers.get(sourceElement));
  sourceElement.classList.remove("is-playing");
  const oldFrame = sourceElement.querySelector("iframe");
  untrackPlayer(oldFrame);
  oldFrame.remove();
  loadAmbientPlayer(sourceElement);
}

function updateModalAudio(project, isMuted) {
  const movedFrame = activeLoopingVideo?.movedFrame;
  if (movedFrame) {
    setPlayerMuted(movedFrame, project, isMuted);
  } else if (player.querySelector("iframe")) {
    const frame = createAmbientFrame(project, isMuted);
    frame.removeAttribute("tabindex");
    player.replaceChildren(frame);
  }
  updateAudioToggle(modalAudioToggle, project, isMuted);
}

// Expanding a looping player opens it with sound on. When the browser supports
// it and the player is already running, the live iframe itself is moved into
// the modal, so there is no reload; closeVideo() moves it back and restores the
// card's own audio setting. Otherwise a fresh player is built (a short load).
function openLoopingVideo(project, sourceElement) {
  const sourceMuted = sourceElement.dataset.muted !== "false";
  const liveFrame = sourceElement.querySelector("iframe");
  const canMove =
    canMoveLivePlayer && liveFrame && sourceElement.classList.contains("is-playing");

  activeLoopingVideo = {
    project,
    sourceElement,
    sourceMuted,
    isMuted: false,
    movedFrame: canMove ? liveFrame : null,
  };

  if (canMove) {
    window.clearTimeout(posterTimers.get(sourceElement));
    sourceElement.classList.remove("is-playing"); // poster fills the card meanwhile
    openVideo(project.id, { looping: true, isMuted: false, liveFrame });
    setPlayerMuted(liveFrame, project, false);
    return;
  }

  // Fallback: keep one audible instance only. The card is restored after the
  // modal iframe is removed, so closing never leaves overlapping audio behind.
  if (!sourceMuted) updateAmbientVideoSource(sourceElement, project, true);
  openVideo(project.id, { looping: true, isMuted: false });
}

// Fills the modal's project panel. Every value goes in through textContent, so
// anything typed in projects.json renders as plain text. The panel appears only
// when there is something beyond the title to say; otherwise the modal looks
// exactly as it did before the panel existed.
function fillVideoInfo(project) {
  const clean = (value) => String(value ?? "").trim();
  const metaParts = [project.client, project.role, project.year].map(clean).filter(Boolean);
  const tools = clean(project.tools);
  const concept = clean(project.concept);
  const hasInfo = metaParts.length > 0 || tools !== "" || concept !== "";

  videoInfoTitle.textContent = hasInfo ? clean(project.title) : "";
  videoInfoMeta.textContent = metaParts.join(" · ");
  videoInfoMeta.hidden = metaParts.length === 0;
  videoInfoTools.textContent = tools;
  videoInfoTools.hidden = tools === "";
  videoInfoConcept.textContent = concept;
  videoInfoConcept.hidden = concept === "";
  videoInfo.hidden = !hasInfo;
  videoInfo.querySelector(".video-info-body").scrollTop = 0;
  modal.classList.toggle("has-info", hasInfo);
  // Every video opens with the phone sheet collapsed (no-op on larger screens).
  resetInfoSheet();
}

function clearVideoInfo() {
  videoInfo.hidden = true;
  modal.classList.remove("has-info");
  [videoInfoTitle, videoInfoMeta, videoInfoTools, videoInfoConcept].forEach((element) => {
    element.textContent = "";
  });
}

/* ---------------------------------------------------------------------------
   Phone: project details as a draggable bottom sheet (portrait videos only)
   On phones a 9:16 video gets the full height; the same .video-info panel
   becomes a sheet docked to the bottom that shows only a grabber until it is
   dragged (or tapped) open. Layout lives in styles.css under the same
   max-width: 580px query; this code only moves the sheet. Desktop, tablet and
   landscape videos never enter sheet mode and keep the side/stacked panel.
   --------------------------------------------------------------------------- */

const sheetLayout = window.matchMedia("(max-width: 580px)");
const infoGrabber = videoInfo.querySelector(".video-info-grabber");
const infoBody = videoInfo.querySelector(".video-info-body");
const SHEET_SPRING = { stiffness: 420, dampingRatio: 0.86 };
const SHEET_FLICK_VELOCITY = 300; // px/s; a faster release snaps in its direction
const SHEET_DRAG_SLOP = 4; // px of movement before a press becomes a drag
const infoSheet = {
  y: null, // current translateY in px; null = resting collapsed via CSS
  collapsedY: 0,
  expanded: false,
  frame: 0,
  drag: null,
  suppressClick: false,
};

function isSheetMode() {
  return (
    sheetLayout.matches &&
    modal.classList.contains("is-portrait") &&
    modal.classList.contains("has-info")
  );
}

// The collapsed offset is defined in CSS (sheet height minus the peek, safe
// area included); read it back resolved rather than duplicating the maths.
function measureCollapsedOffset() {
  const inline = videoInfo.style.transform;
  videoInfo.style.transform = "";
  const offset = new DOMMatrixReadOnly(getComputedStyle(videoInfo).transform).m42;
  videoInfo.style.transform = inline;
  return offset;
}

function syncSheetMetrics() {
  infoSheet.collapsedY = measureCollapsedOffset();
  if (infoSheet.y === null) infoSheet.y = infoSheet.expanded ? 0 : infoSheet.collapsedY;
}

function renderSheet(y) {
  infoSheet.y = y;
  videoInfo.style.transform = `translate3d(0, ${y}px, 0)`;
  const progress = infoSheet.collapsedY > 0 ? 1 - y / infoSheet.collapsedY : 1;
  videoInfo.style.setProperty("--sheet-progress", Math.min(1, Math.max(0, progress)).toFixed(3));
}

function setSheetExpanded(expanded) {
  infoSheet.expanded = expanded;
  infoGrabber.setAttribute("aria-expanded", String(expanded));
  infoGrabber.setAttribute("aria-label", expanded ? "Hide project details" : "Show project details");
  // A collapsed sheet's text is invisible, so keep it out of focus and the
  // accessibility tree too. Outside sheet mode the panel is always readable.
  const concealed = isSheetMode() && !expanded;
  infoBody.inert = concealed;
  videoInfoCta.inert = concealed;
}

function resetInfoSheet() {
  cancelAnimationFrame(infoSheet.frame);
  infoSheet.drag = null;
  infoSheet.y = null;
  modal.classList.remove("is-sheet-dragging");
  videoInfo.style.transform = "";
  videoInfo.style.removeProperty("--sheet-progress");
  setSheetExpanded(false);
}

// Spring from the current position (and release velocity, px/s) to a detent.
function animateSheetTo(expanded, velocity = 0) {
  cancelAnimationFrame(infoSheet.frame);
  syncSheetMetrics();
  setSheetExpanded(expanded);
  const target = expanded ? 0 : infoSheet.collapsedY;

  if (reducedMotion.matches) {
    renderSheet(target);
    return;
  }

  const { stiffness, dampingRatio } = SHEET_SPRING;
  const damping = 2 * Math.sqrt(stiffness) * dampingRatio;
  let position = infoSheet.y;
  let speed = velocity;
  let last = performance.now();

  function step(now) {
    const elapsed = Math.min(0.064, (now - last) / 1000);
    last = now;
    // Fixed small substeps keep the integration stable on slow frames.
    const substeps = Math.max(1, Math.ceil(elapsed / (1 / 240)));
    const h = elapsed / substeps;
    for (let i = 0; i < substeps; i += 1) {
      const acceleration = -stiffness * (position - target) - damping * speed;
      speed += acceleration * h;
      position += speed * h;
    }
    if (Math.abs(speed) < 6 && Math.abs(position - target) < 0.5) {
      renderSheet(target);
      return;
    }
    renderSheet(position);
    infoSheet.frame = requestAnimationFrame(step);
  }
  infoSheet.frame = requestAnimationFrame(step);
}

// iOS-style rubber band past either detent.
function rubberBand(distance, dimension = 160) {
  return (1 - 1 / ((distance * 0.55) / dimension + 1)) * dimension;
}

function startSheetDrag(clientY, time) {
  cancelAnimationFrame(infoSheet.frame);
  syncSheetMetrics();
  infoSheet.drag = {
    startY: clientY,
    startSheetY: infoSheet.y,
    moved: false,
    samples: [{ y: clientY, t: time }],
  };
}

function moveSheetDrag(clientY, time) {
  const drag = infoSheet.drag;
  if (!drag) return;
  const delta = clientY - drag.startY;
  if (!drag.moved) {
    if (Math.abs(delta) < SHEET_DRAG_SLOP) return;
    drag.moved = true;
    // Keeps the video from receiving the gesture while the sheet moves.
    modal.classList.add("is-sheet-dragging");
  }

  let next = drag.startSheetY + delta;
  if (next < 0) next = -rubberBand(-next);
  else if (next > infoSheet.collapsedY) next = infoSheet.collapsedY + rubberBand(next - infoSheet.collapsedY);
  renderSheet(next);

  drag.samples.push({ y: clientY, t: time });
  while (drag.samples.length > 2 && time - drag.samples[0].t > 100) drag.samples.shift();
}

function endSheetDrag() {
  const drag = infoSheet.drag;
  infoSheet.drag = null;
  modal.classList.remove("is-sheet-dragging");
  if (!drag?.moved) return false;

  const first = drag.samples[0];
  const last = drag.samples[drag.samples.length - 1];
  const seconds = (last.t - first.t) / 1000;
  const velocity = seconds > 0 ? (last.y - first.y) / seconds : 0;

  // A flick snaps in its direction; otherwise land on the detent nearest to
  // where the sheet would coast to, projected with UIScrollView's normal
  // deceleration rate (0.998 per ms) as iOS does for its own sheets.
  const DECELERATION = 0.998;
  const coast = ((velocity / 1000) * DECELERATION) / (1 - DECELERATION);
  const expand =
    Math.abs(velocity) > SHEET_FLICK_VELOCITY
      ? velocity < 0
      : infoSheet.y + coast < infoSheet.collapsedY / 2;
  animateSheetTo(expand, velocity);
  return true;
}

infoGrabber.addEventListener("pointerdown", (event) => {
  infoSheet.suppressClick = false;
  if (!isSheetMode() || (event.pointerType === "mouse" && event.button !== 0)) return;
  infoGrabber.setPointerCapture(event.pointerId);
  startSheetDrag(event.clientY, event.timeStamp);
});
infoGrabber.addEventListener("pointermove", (event) => {
  moveSheetDrag(event.clientY, event.timeStamp);
});
infoGrabber.addEventListener("pointerup", () => {
  if (endSheetDrag()) infoSheet.suppressClick = true; // the drag was not a tap
});
infoGrabber.addEventListener("pointercancel", endSheetDrag);
// A tap (or Enter / Space) on the grabber toggles the sheet.
infoGrabber.addEventListener("click", () => {
  if (infoSheet.suppressClick) {
    infoSheet.suppressClick = false;
    return;
  }
  if (isSheetMode()) animateSheetTo(!infoSheet.expanded);
});

// Like an iOS sheet: when the open sheet's text is scrolled to the top,
// pulling down drags the sheet itself instead of over-scrolling the text.
let bodyTouch = null;
infoBody.addEventListener(
  "touchstart",
  (event) => {
    bodyTouch =
      isSheetMode() && infoSheet.expanded && event.touches.length === 1
        ? { y: event.touches[0].clientY, active: false }
        : null;
  },
  { passive: true }
);
infoBody.addEventListener(
  "touchmove",
  (event) => {
    if (!bodyTouch) return;
    const y = event.touches[0].clientY;
    if (!bodyTouch.active) {
      const delta = y - bodyTouch.y;
      if (Math.abs(delta) < 6) return;
      if (delta < 0 || infoBody.scrollTop > 0 || !event.cancelable) {
        bodyTouch = null; // an ordinary scroll of the text
        return;
      }
      bodyTouch.active = true;
      startSheetDrag(y, event.timeStamp);
    }
    event.preventDefault();
    moveSheetDrag(y, event.timeStamp);
  },
  { passive: false }
);
["touchend", "touchcancel"].forEach((type) =>
  infoBody.addEventListener(type, () => {
    if (bodyTouch?.active) endSheetDrag();
    bodyTouch = null;
  })
);

// Rotation / resize: keep the sheet on its detent, or hand the panel back to
// the regular layout if the modal is no longer in sheet mode.
window.addEventListener("resize", () => {
  if (!modal.open) return;
  if (!isSheetMode()) {
    if (infoSheet.y !== null || infoBody.inert) resetInfoSheet();
    return;
  }
  cancelAnimationFrame(infoSheet.frame);
  infoSheet.collapsedY = measureCollapsedOffset();
  renderSheet(infoSheet.expanded ? 0 : infoSheet.collapsedY);
});

function openVideo(projectId, options = {}) {
  const { looping = false, isMuted = true, liveFrame = null } = options;
  const project = projects.find((item) => item.id === projectId) ?? projects[0];

  if (liveFrame) {
    player.replaceChildren();
    player.moveBefore(liveFrame, null);
  } else {
    const isYouTube = getVideoProvider(project.video) === "youtube";
    const embedUrl = looping
      ? getFeatureEmbedUrl(project.video, isMuted)
      : getVideoEmbedUrl(project.video);
    // Built with DOM APIs, not an HTML string: titles are editable content now,
    // and a quote in one must not break the iframe markup.
    const frame = document.createElement("iframe");
    frame.title = project.title;
    frame.src = embedUrl;
    frame.allow = isYouTube
      ? "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      : "autoplay; encrypted-media; fullscreen; picture-in-picture";
    if (isYouTube) frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.setAttribute("allowfullscreen", "");
    player.replaceChildren(frame);
  }
  modal.classList.toggle("is-portrait", project.category === "Shorts & Reels");
  fillVideoInfo(project);
  modalAudioToggle.hidden = !looping;
  if (looping) updateAudioToggle(modalAudioToggle, project, isMuted);
  modal.classList.remove("is-visible", "is-closing");
  modal.classList.add("is-opening");
  modal.showModal();
  document.body.classList.add("modal-open");

  if (reducedMotion.matches) {
    modal.classList.add("is-visible");
    modal.classList.remove("is-opening");
    return;
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (!modal.open || modal.classList.contains("is-closing")) return;
      modal.classList.add("is-visible");
      modal.classList.remove("is-opening");
    });
  });
}

modalAudioToggle.addEventListener("click", () => {
  if (!activeLoopingVideo) return;
  activeLoopingVideo.isMuted = !activeLoopingVideo.isMuted;
  updateModalAudio(activeLoopingVideo.project, activeLoopingVideo.isMuted);
});

const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
let cursorTargetX = 0;
let cursorTargetY = 0;
let cursorCurrentX = 0;
let cursorCurrentY = 0;
let cursorFrame = null;

function renderPlayCursor() {
  const ease = reducedMotion.matches ? 1 : 0.16;
  cursorCurrentX += (cursorTargetX - cursorCurrentX) * ease;
  cursorCurrentY += (cursorTargetY - cursorCurrentY) * ease;
  reelPlayCursor.style.transform = `translate3d(${cursorCurrentX}px, ${cursorCurrentY}px, 0)`;

  const movingX = Math.abs(cursorTargetX - cursorCurrentX) > 0.1;
  const movingY = Math.abs(cursorTargetY - cursorCurrentY) > 0.1;
  cursorFrame = movingX || movingY ? requestAnimationFrame(renderPlayCursor) : null;
}

function queuePlayCursorFrame() {
  if (cursorFrame === null) cursorFrame = requestAnimationFrame(renderPlayCursor);
}

reelPlayer.addEventListener("pointerenter", (event) => {
  if (!finePointer.matches) return;
  cursorTargetX = event.clientX;
  cursorTargetY = event.clientY;
  cursorCurrentX = event.clientX;
  cursorCurrentY = event.clientY;
  reelPlayCursor.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0)`;
  reelStage.classList.add("is-play-cursor-visible");
});

reelPlayer.addEventListener("pointermove", (event) => {
  if (!finePointer.matches) return;
  cursorTargetX = event.clientX;
  cursorTargetY = event.clientY;
  queuePlayCursorFrame();
});

reelPlayer.addEventListener("pointerleave", () => {
  reelStage.classList.remove("is-play-cursor-visible");
});

// Clicking the showreel expands it the same way as any looping player:
// instantly (the live background iframe moves into the modal) and with sound,
// with its project details beside it.
function openShowreel() {
  if (showreelProject) openLoopingVideo(showreelProject, reelMedia);
  else openVideo("showreel");
}

reelPlayer.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  openShowreel();
});

function closeVideo(onClosed) {
  if (!modal.open || modal.classList.contains("is-closing")) return;

  function finishClose() {
    const looping = activeLoopingVideo;
    activeLoopingVideo = null;

    // A live player borrowed from its card goes back without reloading, and the
    // card returns to its own audio setting (not the modal's).
    if (looping?.movedFrame && looping.sourceElement.isConnected) {
      const { project, sourceElement, movedFrame, sourceMuted } = looping;
      sourceElement.moveBefore(movedFrame, sourceElement.firstChild);
      setPlayerMuted(movedFrame, project, sourceMuted);
      sourceElement.classList.add("is-playing");
    }

    modal.classList.remove("is-visible", "is-opening", "is-closing");
    modal.close();
    player.innerHTML = "";
    modalAudioToggle.hidden = true;
    modal.classList.remove("is-portrait");
    clearVideoInfo();
    if (looping && !looping.movedFrame) {
      const { project, sourceElement, sourceMuted } = looping;
      updateAmbientVideoSource(sourceElement, project, sourceMuted);
    }
    document.body.classList.remove("modal-open");
    if (keepsPlayers) scheduleWarmStep();
    if (typeof onClosed === "function") onClosed();
  }

  if (reducedMotion.matches) {
    finishClose();
    return;
  }

  modal.classList.remove("is-visible", "is-opening");
  modal.classList.add("is-closing");
  window.setTimeout(finishClose, 320);
}

document.addEventListener("click", (event) => {
  const trigger = event.target.closest("[data-video]");
  if (!trigger) return;
  if (trigger === reelPlayer) openShowreel();
  else openVideo(trigger.dataset.video);
});

// No × button by design: the modal closes on a backdrop click or Esc only.
// "Work with me" in the project panel: close the player, bring the contact
// section into view, and open the message form if it is not already showing.
videoInfoCta.addEventListener("click", () => {
  closeVideo(() => {
    scrollToSection(document.querySelector("#contact"));
    if (!contactSwitcher.classList.contains("is-form")) contactToggle.click();
  });
});
modal.addEventListener("click", (event) => {
  if (event.target !== modal) return;
  // Phone sheet: a tap outside an open sheet closes the sheet first, as on iOS.
  if (isSheetMode() && infoSheet.expanded) {
    animateSheetTo(false);
    return;
  }
  closeVideo();
});
modal.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeVideo();
});

const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.18 }
);

document.querySelectorAll(".reveal").forEach((element) => observer.observe(element));

/* The header (top-left mark + menu) stays hidden while the hero is on screen
   and slides in once the visitor scrolls past most of it. */
const siteHeader = document.querySelector(".site-header");
let headerFrame = 0;
function updateHeaderVisibility() {
  headerFrame = 0;
  const heroLeft = hero.getBoundingClientRect().bottom < window.innerHeight * 0.35;
  siteHeader.classList.toggle("is-hidden", !heroLeft);
}
window.addEventListener(
  "scroll",
  () => {
    if (!headerFrame) headerFrame = requestAnimationFrame(updateHeaderVisibility);
  },
  { passive: true }
);
window.addEventListener("resize", updateHeaderVisibility);
updateHeaderVisibility();

const navigationLinks = [...document.querySelectorAll('.site-header nav a[href^="#"]')];
const navigationSections = navigationLinks
  .map((link) => document.querySelector(link.getAttribute("href")))
  .filter(Boolean);

function setActiveNavigation(sectionId) {
  navigationLinks.forEach((link) => {
    const isActive = link.getAttribute("href") === `#${sectionId}`;
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

function updateActiveNavigation() {
  const viewportAnchor = window.innerHeight * 0.4;
  const activeSection = navigationSections.find((section) => {
    const bounds = section.getBoundingClientRect();
    return bounds.top <= viewportAnchor && bounds.bottom > viewportAnchor;
  });
  setActiveNavigation(activeSection?.id);
}

const navigationObserver = new IntersectionObserver(updateActiveNavigation, {
  rootMargin: "-35% 0px -55% 0px",
  threshold: 0,
});

navigationSections.forEach((section) => navigationObserver.observe(section));
navigationLinks.forEach((link) => {
  link.addEventListener("click", () => {
    setActiveNavigation(link.getAttribute("href").slice(1));
  });
});
updateActiveNavigation();

/* ---------------------------------------------------------------------------
   In-page links that skip the pinned About stretch
   A native smooth scroll past About spends most of its time in the pinned
   stretch, where the screen does not move, so it looks like it stalls. Links
   to sections (the hero pill, the menu, "Work with me") instead run one eased
   scroll whose path leaves that stretch out: it is jumped in a single frame —
   invisible, because the pinned stage looks the same at both ends — and the
   numbers simply land on their final values.
   --------------------------------------------------------------------------- */
let pageScrollFrame = 0;

function pinnedRange() {
  const travel = reelSection.offsetHeight - reelStage.offsetHeight;
  if (travel <= 0 || getComputedStyle(reelStage).position !== "sticky") return null;
  const start = reelSection.offsetTop;
  return { start, end: start + travel, travel };
}

function scrollToSection(target) {
  cancelAnimationFrame(pageScrollFrame);
  const from = window.scrollY;
  const to = Math.min(
    target.getBoundingClientRect().top + from,
    document.documentElement.scrollHeight - window.innerHeight
  );
  if (reducedMotion.matches) {
    window.scrollTo({ top: to, behavior: "instant" });
    return;
  }

  // Work in a "virtual" distance with the pinned stretch removed, then map
  // each eased step back to a real scroll position.
  const pinned = pinnedRange();
  const toVirtual = (y) => {
    if (!pinned || y <= pinned.start) return y;
    return y >= pinned.end ? y - pinned.travel : pinned.start;
  };
  const toReal = (v) => (!pinned || v <= pinned.start ? v : v + pinned.travel);
  const vFrom = toVirtual(from);
  const vTo = toVirtual(to);
  const distance = vTo - vFrom;
  const duration = Math.min(1100, 420 + Math.abs(distance) * 0.35);
  const startTime = performance.now();
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  // performance.now(), not the rAF timestamp: a frame's timestamp can be
  // earlier than the click that started the scroll.
  function step() {
    const t = Math.min(1, Math.max(0, (performance.now() - startTime) / duration));
    window.scrollTo({ top: toReal(vFrom + distance * ease(t)), behavior: "instant" });
    if (t < 1) pageScrollFrame = requestAnimationFrame(step);
  }
  pageScrollFrame = requestAnimationFrame(step);
}

// A wheel or touch from the visitor takes over from a scroll in progress.
["wheel", "touchstart", "keydown"].forEach((type) =>
  window.addEventListener(type, () => cancelAnimationFrame(pageScrollFrame), { passive: true })
);

document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const id = link.getAttribute("href").slice(1);
  const target = id && document.getElementById(id);
  if (!target) return;
  event.preventDefault();
  scrollToSection(target);
  history.replaceState(null, "", `#${id}`);
});

/* Selected clients (About): built from src/clients.json. */
(function renderClients() {
  const list = document.querySelector("[data-clients]");
  if (!list) return;
  const base = import.meta.env.BASE_URL; // "/toby-portfolio/" — public files live under it
  for (const client of clients) {
    const item = document.createElement("li");
    const logo = document.createElement("img");
    logo.src = `${base}clients/${client.logo}`;
    logo.alt = client.name;
    logo.title = client.name;
    logo.width = 240;
    logo.height = 240;
    logo.loading = "lazy";
    logo.decoding = "async";
    item.append(logo);
    list.append(item);
  }
  if (!clients.length) list.closest(".reel-clients")?.remove();
})();

/* ---------------------------------------------------------------------------
   Hero tunnel
   Project thumbnails on the inside of a ring, seen from just inside it, so the
   far cards are small and the near ones swing past the screen edges. Every
   card has the same height and keeps its video's ratio (16:9 or 9:16).

   Cards are not spaced by a fixed angle: each card is turned partway back
   toward the camera (FACE), which makes it look wider than its slice of the
   ring near the sides. So every frame the cards are laid out outward from the
   centre, each step sized to keep the same *visible* gap between neighbours.
   The pointer steers the speed (towards an edge = faster that way) and tilts
   the ring; hovering or focusing a card nearly stops it.
   --------------------------------------------------------------------------- */
const tunnel = document.querySelector("[data-tunnel]");
const tunnelRing = tunnel.querySelector(".hero-ring");
const heroPortrait = document.querySelector(".hero-portrait");
const heroCopy = document.querySelector(".hero-copy");
// Where the head starts inside portrait.webp (the image has headroom above the hair).
const PORTRAIT_HEAD_TOP = 0.165;

const TUNNEL = {
  depth: 0.42, // camera distance as a fraction of the ring radius (smaller = deeper)
  radius: 0.56, // ring radius as a fraction of the viewport width
  cardHeight: 0.33, // card height as a fraction of the ring radius
  gap: 0.09, // visible gap between neighbours, as a fraction of card height
  face: 0.75, // 0 = cards face the ring's axis, 1 = all face straight ahead
  slots: 16, // cards on the ring; projects repeat to fill it
  idleSpeed: 5, // degrees per second
  steerSpeed: 32, // extra degrees per second with the pointer at an edge
};
const DEG = Math.PI / 180;

// Alternate landscape and portrait work so the ring has rhythm, then fill the
// slots. Repeats sit exactly half a ring from their twin, so the same
// thumbnail is never on screen twice.
function tunnelSequence() {
  const work = projects.filter((project) => project.id !== "showreel");
  const portrait = work.filter((project) => project.category === "Shorts & Reels");
  const landscape = work.filter((project) => project.category !== "Shorts & Reels");
  const order = [];
  for (let i = 0; i < Math.max(portrait.length, landscape.length); i += 1) {
    if (landscape[i]) order.push(landscape[i]);
    if (portrait[i]) order.push(portrait[i]);
  }
  const half = TUNNEL.slots / 2;
  if (order.length >= TUNNEL.slots || order.length < half) {
    const filled = [...order];
    while (filled.length < 12) filled.push(...order);
    return filled.map((project, index) => ({ project, isRepeat: index >= order.length }));
  }
  const firstHalf = order.slice(0, half);
  const rest = order.slice(half);
  const repeats = order.slice(0, half - rest.length);
  return [
    ...firstHalf.map((project) => ({ project, isRepeat: false })),
    ...repeats.map((project) => ({ project, isRepeat: true })),
    ...rest.map((project) => ({ project, isRepeat: false })),
  ];
}

const tunnelState = {
  cards: [], // { element, width, lift }
  radius: 0,
  perspective: 0,
  gap: 0,
  position: 0, // in cards along the sequence
  speed: TUNNEL.idleSpeed,
  tilt: 0,
  tiltTarget: 0,
  pointerX: 0, // -1 … 1
  hovered: null,
  frame: 0,
  last: 0,
  visible: true,
};

function buildTunnel() {
  const sequence = tunnelSequence();
  const fragment = document.createDocumentFragment();
  tunnelState.cards = sequence.map(({ project, isRepeat }) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "tunnel-card";
    card.dataset.video = project.id;
    card.dataset.portrait = String(project.category === "Shorts & Reels");
    if (isRepeat) {
      // The twin is the same project; keep one copy in the tab order.
      card.setAttribute("aria-hidden", "true");
      card.tabIndex = -1;
    } else {
      card.setAttribute("aria-label", `Play ${project.title}`);
    }
    card.innerHTML = `
      <img alt="" decoding="async" draggable="false" />
      <span class="tunnel-card-label" aria-hidden="true"></span>
    `;
    card.querySelector(".tunnel-card-label").textContent = project.title;
    const image = card.querySelector("img");
    applyThumbnail(image, project, () => image.remove());

    const hover = () => {
      tunnelState.hovered = card;
      card.classList.add("is-hovered");
    };
    const unhover = () => {
      if (tunnelState.hovered === card) tunnelState.hovered = null;
      card.classList.remove("is-hovered");
    };
    card.addEventListener("pointerenter", hover);
    card.addEventListener("pointerleave", unhover);
    card.addEventListener("focus", hover);
    card.addEventListener("blur", unhover);

    fragment.append(card);
    return { element: card, width: 0, lift: 0 };
  });
  tunnelRing.replaceChildren(fragment);
}

function sizeTunnel() {
  const viewportWidth = window.innerWidth;
  const isPhone = viewportWidth <= 580;
  // The radius follows the viewport, so the nearest cards always reach the edges.
  // Phones get a relatively wider ring and bigger cards, or the tunnel reads as a thin strip.
  tunnelState.radius = isPhone
    ? Math.max(viewportWidth * 0.9, 300)
    : Math.max(viewportWidth * TUNNEL.radius, 380);
  tunnelState.perspective = tunnelState.radius * TUNNEL.depth;
  const cardHeight = tunnelState.radius * (isPhone ? 0.5 : TUNNEL.cardHeight);
  tunnelState.gap = cardHeight * TUNNEL.gap;
  tunnel.style.setProperty("--tunnel-perspective", `${tunnelState.perspective}px`);
  tunnelRing.style.setProperty("--radius", `${tunnelState.radius}px`);
  tunnelState.cards.forEach((card) => {
    const portrait = card.element.dataset.portrait === "true";
    card.width = portrait ? (cardHeight * 9) / 16 : (cardHeight * 16) / 9;
    card.element.style.setProperty("--card-w", `${card.width}px`);
    card.element.style.setProperty("--card-h", `${cardHeight}px`);
  });
}

// How much wider a card looks than its slice of the ring at angle theta, both
// measured across the line of sight from the camera.
function tunnelSpacingRatio(theta) {
  const { radius, perspective } = tunnelState;
  const x = -radius * Math.sin(theta);
  const z = -radius * Math.cos(theta);
  const sightX = x;
  const sightZ = z - perspective;
  const sight = Math.hypot(sightX, sightZ);
  const ringX = -Math.cos(theta);
  const ringZ = Math.sin(theta);
  const faceAngle = theta * (1 - TUNNEL.face);
  const cardX = -Math.cos(faceAngle);
  const cardZ = Math.sin(faceAngle);
  const ringAcross = Math.abs(ringX * sightZ - ringZ * sightX) / sight;
  const cardAcross = Math.abs(cardX * sightZ - cardZ * sightX) / sight;
  return cardAcross / Math.max(ringAcross, 0.18);
}

// Angle between two neighbouring card centres, stepping from `from` in `direction`.
function tunnelStep(from, widthA, widthB, direction) {
  const arc = (widthA + widthB) / 2 + tunnelState.gap;
  let step = arc / tunnelState.radius;
  for (let i = 0; i < 5; i += 1) {
    step = (arc * tunnelSpacingRatio(from + (direction * step) / 2)) / tunnelState.radius;
  }
  return step;
}

// The step from card i to i+1 that ends exactly on the centre line, so the
// layout does not jump when the next card becomes the anchor.
function tunnelCentreStep(index) {
  const { cards } = tunnelState;
  const arc = (cards[index].width + cards[(index + 1) % cards.length].width) / 2 + tunnelState.gap;
  let step = arc / tunnelState.radius;
  for (let i = 0; i < 6; i += 1) step = (arc * tunnelSpacingRatio(-step / 2)) / tunnelState.radius;
  return step;
}

function placeTunnelCard(card, theta, elapsed) {
  const degrees = Math.abs(theta) / DEG;
  // No fade: cards swing out past the screen edge and are only hidden once
  // they are off screen, just before they would reach the camera plane.
  card.element.style.visibility = degrees < 112 ? "visible" : "hidden";
  card.element.style.setProperty("--angle", `${(theta / DEG).toFixed(3)}deg`);
  card.element.style.setProperty("--face", `${((-theta / DEG) * TUNNEL.face).toFixed(3)}deg`);
  const liftTarget = card.element === tunnelState.hovered ? 60 : 0;
  card.lift += (liftTarget - card.lift) * Math.min(1, elapsed * 8);
  card.element.style.setProperty("--lift", `${card.lift.toFixed(1)}px`);
}

function renderTunnel(now) {
  const state = tunnelState;
  const elapsed = Math.min(0.05, (now - state.last) / 1000);
  state.last = now;
  const { cards } = state;
  const count = cards.length;

  const edge = Math.sign(state.pointerX) * Math.abs(state.pointerX) ** 1.6;
  let target = TUNNEL.idleSpeed * (1 - Math.abs(edge)) - edge * TUNNEL.steerSpeed;
  if (state.hovered) target *= 0.08;
  if (reducedMotion.matches) target = 0;
  state.speed += (target - state.speed) * Math.min(1, elapsed * 3);
  state.tilt += (state.tiltTarget - state.tilt) * Math.min(1, elapsed * 4);
  tunnelRing.style.transform = `rotateX(${state.tilt.toFixed(3)}deg)`;

  const anchorBefore = ((Math.floor(state.position) % count) + count) % count;
  state.position += (state.speed * DEG * elapsed) / tunnelCentreStep(anchorBefore);
  const fraction = state.position - Math.floor(state.position);
  const anchor = ((Math.floor(state.position) % count) + count) % count;
  const anchorTheta = -fraction * tunnelCentreStep(anchor);

  placeTunnelCard(cards[anchor], anchorTheta, elapsed);
  const forward = Math.ceil((count - 1) / 2);
  let theta = anchorTheta;
  for (let k = 1; k <= forward; k += 1) {
    const previous = cards[(anchor + k - 1) % count];
    const card = cards[(anchor + k) % count];
    theta += tunnelStep(theta, previous.width, card.width, 1);
    placeTunnelCard(card, theta, elapsed);
  }
  theta = anchorTheta;
  for (let k = 1; k <= count - 1 - forward; k += 1) {
    const previous = cards[(anchor - k + 1 + count) % count];
    const card = cards[(anchor - k + count) % count];
    theta -= tunnelStep(theta, previous.width, card.width, -1);
    placeTunnelCard(card, theta, elapsed);
  }

  state.frame = requestAnimationFrame(renderTunnel);
}

// Runs only while the hero is on screen and the tab is visible.
function syncTunnelLoop() {
  const shouldRun = tunnelState.visible && !document.hidden;
  if (shouldRun && !tunnelState.frame) {
    tunnelState.last = performance.now();
    tunnelState.frame = requestAnimationFrame(renderTunnel);
  } else if (!shouldRun && tunnelState.frame) {
    cancelAnimationFrame(tunnelState.frame);
    tunnelState.frame = 0;
  }
}

buildTunnel();
// Centre the ring midway between the bottom of the title block (the pill) and
// the top of the head, so the far cards sit with equal space above and below.
// Measured from layout boxes (offsetTop/offsetHeight), which ignore the intro's
// translate/scale, so it is correct before the intro has played.
function placeTunnel() {
  const copyBottom = heroCopy.offsetTop + heroCopy.offsetHeight;
  const headTop = heroPortrait.offsetTop + heroPortrait.offsetHeight * PORTRAIT_HEAD_TOP;
  if (headTop <= copyBottom) return; // not laid out yet (or no room): keep the CSS default
  hero.style.setProperty("--ring-y", `${Math.round((copyBottom + headTop) / 2)}px`);
}

function layoutTunnel() {
  sizeTunnel();
  placeTunnel();
}

layoutTunnel();
window.addEventListener("resize", layoutTunnel);
heroPortrait.addEventListener("load", placeTunnel);
document.fonts?.ready.then(placeTunnel);
new IntersectionObserver(([entry]) => {
  tunnelState.visible = entry.isIntersecting;
  syncTunnelLoop();
}).observe(hero);
document.addEventListener("visibilitychange", syncTunnelLoop);

hero.addEventListener("pointermove", (event) => {
  if (!finePointer.matches || reducedMotion.matches) return;
  const bounds = hero.getBoundingClientRect();
  const relativeX = (event.clientX - bounds.left) / bounds.width - 0.5;
  tunnelState.pointerX = relativeX * 2;
  tunnelState.tiltTarget = (((event.clientY - bounds.top) / bounds.height) * 2 - 1) * -4;
  const relativeY = (event.clientY - bounds.top) / bounds.height - 0.5;
  heroPortrait.style.setProperty("--portrait-x", `${(relativeX * 36).toFixed(1)}px`);
  heroPortrait.style.setProperty("--portrait-y", `${(relativeY * 14).toFixed(1)}px`);
  heroPortrait.style.setProperty("--portrait-tilt", `${(relativeX * 3).toFixed(2)}deg`);
});
hero.addEventListener("pointerleave", () => {
  tunnelState.pointerX = 0;
  tunnelState.tiltTarget = 0;
  heroPortrait.style.setProperty("--portrait-x", "0px");
  heroPortrait.style.setProperty("--portrait-y", "0px");
  heroPortrait.style.setProperty("--portrait-tilt", "0deg");
});

// Page-load intro (staggered in CSS). Waits for the portrait so it does not
// rise in half-decoded; the timer keeps a slow image from holding the page.
function playHeroIntro() {
  if (hero.classList.contains("is-loaded")) return;
  requestAnimationFrame(() => requestAnimationFrame(() => hero.classList.add("is-loaded")));
}
if (heroPortrait.complete) playHeroIntro();
else heroPortrait.addEventListener("load", playHeroIntro, { once: true });
window.setTimeout(playHeroIntro, 1500);

/* ---------------------------------------------------------------------------
   About numbers — counted by the scroll
   While the showreel is pinned, scroll progress (0 → 1 across the pinned
   stretch) reveals the numbers one after another and counts each one up over
   its own slice. Scrolling back counts down again. On phones the stage is not
   pinned, so the count simply follows the section scrolling into view.
   --------------------------------------------------------------------------- */
const reelSection = document.querySelector(".reel");
const reelStats = [...document.querySelectorAll(".reel-stats > div")];
const reelIntro = document.querySelector(".reel-intro");
const reelSlide = document.querySelector(".reel-slide");
const REVEAL_GAP = 48; // px between the introduction and the numbers once open

// How far the numbers + showreel must slide down so they sit just under the
// introduction. Only meaningful while the stage is pinned (desktop/tablet).
function measureReelReveal() {
  if (getComputedStyle(reelStage).position !== "sticky") {
    reelSlide.style.setProperty("--reveal-shift", "0px");
    return;
  }
  const introBottom = reelIntro.offsetTop + reelIntro.offsetHeight;
  const shift = Math.max(0, introBottom + REVEAL_GAP - reelSlide.offsetTop);
  reelSlide.style.setProperty("--reveal-shift", `${Math.round(shift)}px`);
}

function setReelReveal(slide, text = slide) {
  reelStage.style.setProperty("--reveal", slide.toFixed(3));
  reelStage.style.setProperty("--intro-in", text.toFixed(3));
  // Hidden while closed so it never sits over (and blocks) the showreel.
  reelIntro.style.visibility = text > 0.01 ? "visible" : "hidden";
}

const easeOutCubic = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

function formatReelStat(element, value) {
  if (element.dataset.format === "plus") return `${Math.round(value)}+`;
  if (element.dataset.format === "millions") return `${value.toFixed(1)}M`;
  return `${Math.round(value)}`;
}

function showFinalReelStats() {
  setReelReveal(1);
  reelStats.forEach((element) => {
    element.style.setProperty("--stat-in", "1");
    element.querySelector("dd").textContent = formatReelStat(element, Number(element.dataset.stat));
  });
}

let reelStatsFrame = 0;
function updateReelStats() {
  reelStatsFrame = 0;
  // Without the pin the timeline would hide the introduction (visibility:
  // hidden keeps its space, so it read as a blank gap) until the section was
  // well past the middle of the screen, then pop it in.
  if (reducedMotion.matches || reelUnpinned.matches) {
    showFinalReelStats();
    return;
  }
  // Progress runs from the section's top entering the bottom of the screen to
  // the end of the pinned stretch, so the numbers are already arriving while
  // the section scrolls in (no empty stage) and finish while it is pinned.
  const bounds = reelSection.getBoundingClientRect();
  const travel = Math.max(0, bounds.height - reelStage.offsetHeight); // pinned scroll distance
  const viewport = window.innerHeight;
  const progress = Math.min(1, Math.max(0, (viewport - bounds.top) / (viewport + travel)));
  // Timeline: the numbers come in one after another and count up (from 20%,
  // done by ~54%); then the introduction opens and holds to the end.
  // The numbers + showreel slide down first (55–85%); the text fades in from
  // 70%, when the slide has already cleared the space (no overlap).
  setReelReveal(
    easeOutCubic((progress - 0.55) / 0.3),
    easeOutCubic((progress - 0.7) / 0.16)
  );
  reelStats.forEach((element, index) => {
    const start = 0.2 + index * 0.07;
    const span = 0.2;
    const t = easeOutCubic((progress - start) / span);
    element.style.setProperty("--stat-in", Math.min(1, t * 1.6).toFixed(3));
    element.querySelector("dd").textContent = formatReelStat(
      element,
      Number(element.dataset.stat) * t
    );
  });
}

function queueReelStats() {
  if (!reelStatsFrame) reelStatsFrame = requestAnimationFrame(updateReelStats);
}

window.addEventListener("scroll", queueReelStats, { passive: true });
measureReelReveal();
window.addEventListener("resize", measureReelReveal);
document.fonts?.ready.then(measureReelReveal);
window.addEventListener("resize", queueReelStats);
reducedMotion.addEventListener("change", queueReelStats);
updateReelStats();

// EmailJS public key (safe to ship: it only allows sending through the
// configured template). The SDK loads with `defer` from index.html, and in the
// production build this module can run before it, so the key is passed on each
// send instead of through emailjs.init() at startup.
const EMAILJS_PUBLIC_KEY = "PSLVaeR7Fv7l-KVyg";

const contactToggle = document.querySelector(".contact-toggle");
const contactSwitcher = document.querySelector(".contact-switcher");
const contactForm = document.querySelector(".contact-form");
const formStatus = document.querySelector(".form-status");
const formSubmitButton = contactForm.querySelector(".form-submit");
const formSubmitLabel = formSubmitButton.querySelector("span");
const successTitle = contactForm.querySelector("[data-success-title]");
const successCopy = contactForm.querySelector("[data-success-copy]");
let successResetTimer = null;

// The form opens below the Contact pills: the switcher animates from 0 to
// the form's height. Closed, it takes no space.
function sizeContactPanel() {
  const isOpen = contactSwitcher.classList.contains("is-form");
  const panelHeight = isOpen ? Math.ceil(contactForm.getBoundingClientRect().height) : 0;
  contactSwitcher.style.setProperty("--contact-panel-height", `${panelHeight}px`);
}

contactToggle.addEventListener("click", () => {
  const showForm = !contactSwitcher.classList.contains("is-form");
  contactSwitcher.classList.toggle("is-form", showForm);
  contactToggle.setAttribute("aria-expanded", String(showForm));
  contactForm.setAttribute("aria-hidden", String(!showForm));
  contactToggle.querySelector("span").textContent = showForm ? "Close" : "Get in Touch";
  requestAnimationFrame(sizeContactPanel);

  if (showForm) contactForm.querySelector("input").focus({ preventScroll: true });
});

contactForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!contactForm.reportValidity()) return;

  const data = new FormData(contactForm);
  const templateParams = {
    from_name: String(data.get("from_name") ?? "").trim(),
    from_email: String(data.get("from_email") ?? "").trim(),
    budget: String(data.get("budget") ?? "").trim(),
    message: String(data.get("message") ?? "").trim(),
  };

  formStatus.textContent = "Sending...";
  formSubmitLabel.textContent = "Sending...";
  formSubmitButton.disabled = true;
  formSubmitButton.setAttribute("aria-busy", "true");

  try {
    if (!window.emailjs) throw new Error("EmailJS SDK failed to load");
    await window.emailjs.send("service_portfolio", "template_pm58y13", templateParams, {
      publicKey: EMAILJS_PUBLIC_KEY,
    });
    contactForm.reset();
    formStatus.textContent = "";
    successTitle.textContent = `Thanks, ${templateParams.from_name}.`;
    successCopy.textContent = "Your message has been sent successfully.";
    contactForm.classList.add("is-success");

    window.clearTimeout(successResetTimer);
    successResetTimer = window.setTimeout(() => {
      contactForm.classList.remove("is-success");
      window.setTimeout(() => {
        successTitle.textContent = "";
        successCopy.textContent = "";
      }, 360);
    }, 5000);
  } catch (error) {
    console.error("EmailJS send failed:", error);
    formStatus.textContent = "Something went wrong. Please try again or email me directly.";
  } finally {
    formSubmitButton.disabled = false;
    formSubmitLabel.textContent = "Send Message";
    formSubmitButton.removeAttribute("aria-busy");
    requestAnimationFrame(sizeContactPanel);
  }
});

const contactPanelObserver = new ResizeObserver(() => sizeContactPanel());
contactPanelObserver.observe(contactForm);

window.addEventListener("resize", () => requestAnimationFrame(sizeContactPanel));
requestAnimationFrame(sizeContactPanel);

/* ---------------------------------------------------------------------------
   VideoObject structured data (for search engines, invisible to visitors)
   Built from projects.json at load. Google requires name, description,
   thumbnailUrl and uploadDate, so only videos with a concept and a 4-digit
   year are described; others are skipped rather than published half-empty.
   --------------------------------------------------------------------------- */
(function addVideoStructuredData() {
  const describable = projects.filter(
    (project) =>
      project.id !== "showreel" &&
      String(project.concept ?? "").trim() !== "" &&
      /^\d{4}$/.test(String(project.year ?? "").trim())
  );
  if (describable.length === 0) return;

  Promise.all(
    describable.map((project) =>
      getProjectThumbnail(project.video)
        .then(({ url }) => ({
          "@type": "VideoObject",
          name: String(project.title).trim(),
          description: String(project.concept).trim(),
          thumbnailUrl: url,
          uploadDate: `${String(project.year).trim()}-01-01`,
          embedUrl: getVideoEmbedUrl(project.video).split("?")[0],
        }))
        .catch(() => null)
    )
  ).then((videos) => {
    const items = videos.filter(Boolean);
    if (items.length === 0) return;
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.textContent = JSON.stringify({ "@context": "https://schema.org", "@graph": items });
    document.head.append(script);
  });
})();

/* ---------------------------------------------------------------------------
   About "Read more" (phones): unfolds the second paragraph.
   --------------------------------------------------------------------------- */
const reelIntroToggle = document.querySelector(".reel-intro-toggle");
const reelIntroMore = document.querySelector(".reel-intro-more");
reelIntroToggle?.addEventListener("click", () => {
  const open = reelIntroToggle.getAttribute("aria-expanded") !== "true";
  reelIntroToggle.setAttribute("aria-expanded", String(open));
  reelIntroToggle.querySelector("span").textContent = open ? "Show less" : "Read more";
  reelIntroMore.classList.toggle("is-open", open);
});
