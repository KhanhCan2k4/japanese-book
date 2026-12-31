const dictionaryPath = "./assets/vendor/kuromoji/dict/";

const sourceText = document.getElementById("sourceText");
const inputForm = document.getElementById("inputForm");
const inputScreen = document.getElementById("inputScreen");
const readerScreen = document.getElementById("readerScreen");
const inputError = document.getElementById("inputError");
const bookStage = document.getElementById("bookStage");
const actionMenu = document.getElementById("actionMenu");
const readerActions = document.querySelector(".reader-actions");
const menuButton = document.getElementById("menuButton");
const furiganaToggle = document.getElementById("furiganaButton");
const vocabToggle = document.getElementById("vocabButton");
const fontValue = document.getElementById("fontValue");
let fontSize = 26;
let pages = [];
let analyzedParagraphs = [];
let analyzerPromise = null;
let isRendering = false;
let currentPage = 0;
let activeTurn = null;
let turnTimer = 0;
let resizeTimer = 0;
let menuPointer = null;
let suppressMenuClick = false;

function getJapaneseAnalyzer() {
  if (!analyzerPromise) {
    if (typeof KuromojiAnalyzer !== "function" || !window.Kuroshiro ||
      !Kuroshiro.Util || typeof Kuroshiro.Util.kanaToHiragna !== "function") {
      return Promise.reject(new Error("Japanese analysis libraries did not load."));
    }
    const analyzer = new KuromojiAnalyzer({ dictPath: dictionaryPath });
    analyzerPromise = analyzer.init().then(() => analyzer).catch(error => {
      analyzerPromise = null;
      throw error;
    });
  }
  return analyzerPromise;
}

function paragraphText(segments) {
  return segments.map(segment => segment.text).join("");
}

async function tokenizeParagraph(text, analyzer) {
  const segments = [];
  const chunks = text.match(/\s+|[^\s]+/gu) || [];
  for (const chunk of chunks) {
    if (/^\s+$/u.test(chunk)) {
      if (segments.length) segments[segments.length - 1].text += chunk;
      else segments.push({ text: chunk, reading: "" });
      continue;
    }

    const segmentStart = segments.length;
    const tokens = await analyzer.parse(chunk);
    const parsedText = tokens.map(token => token.surface_form).join("");
    if (parsedText !== chunk) {
      segments.push({ text: chunk, reading: "" });
      continue;
    }

    for (const token of tokens) {
      const wordText = token.surface_form;
      if (/^[、。，．！？!?「」『』（）()…・：；]$/.test(wordText) && segments.length > segmentStart) {
        segments[segments.length - 1].text += wordText;
        continue;
      }
      const reading = token.reading && token.reading !== "*" ?
        Kuroshiro.Util.kanaToHiragna(token.reading) : "";
      segments.push({ text: wordText, reading });
    }
  }
  return segments;
}

async function analyzeText(text, analyzer) {
  const normalizedText = text.trim().replace(/\r\n?/g, "\n");
  const paragraphs = normalizedText.split(/\n[ \t]*\n+/).map(part => part.trim()).filter(Boolean);
  const result = [];
  for (const paragraph of paragraphs) {
    result.push(await tokenizeParagraph(paragraph, analyzer));
  }
  return result;
}

function fitsPage(pageText) {
  const page = createPage(-1, pageText);
  page.style.position = "absolute";
  page.style.top = "0";
  page.style.left = "0";
  page.style.width = "50%";
  page.style.visibility = "hidden";
  page.style.pointerEvents = "none";
  bookStage.append(page);
  const copy = page.querySelector(".page-copy");
  const fits = copy.scrollHeight <= copy.clientHeight + 1 &&
    copy.scrollWidth <= copy.clientWidth + 1;
  page.remove();
  return fits;
}

function makePages(paragraphs) {
  const result = [];
  let pageParagraphs = [];

  for (const segments of paragraphs) {
    if (!segments.length) continue;
    if (pageParagraphs.length) pageParagraphs.push([]);
    else pageParagraphs = [[]];

    for (const segment of segments) {
      const candidate = pageParagraphs.map(paragraph => paragraph.slice());
      candidate[candidate.length - 1].push(segment);
      if (fitsPage(candidate)) {
        pageParagraphs = candidate;
        continue;
      }

      const completedParagraphs = pageParagraphs.filter(paragraph => paragraph.length);
      if (completedParagraphs.length) result.push(completedParagraphs);
      pageParagraphs = [];

      if (fitsPage([[segment]])) {
        pageParagraphs = [[segment]];
        continue;
      }

      let fragment = "";
      for (const char of Array.from(segment.text)) {
        if (fragment && !fitsPage([[{ text: fragment + char, reading: "" }]])) {
          result.push([[{ text: fragment, reading: "" }]]);
          fragment = char;
        } else {
          fragment += char;
        }
      }
      if (fragment) pageParagraphs = [[{ text: fragment, reading: "" }]];
    }
  }

  const finalParagraphs = pageParagraphs.filter(paragraph => paragraph.length);
  if (finalParagraphs.length) result.push(finalParagraphs);
  return result;
}

function addReadingToken(container, wordText, reading, tone = 0) {
  const token = document.createElement("span");
  token.className = "reading-token";
  if (vocabToggle.getAttribute("aria-pressed") === "true") {
    token.classList.add("mark-vocab");
    token.dataset.tone = String(tone % 4);
  }

  const containsKanji = /[\u3400-\u4DBF\u4E00-\u9FFF々〆ヶ]/.test(wordText);
  if (reading && containsKanji && furiganaToggle.getAttribute("aria-pressed") === "true") {
    token.classList.add("has-furigana");
    const topReading = document.createElement("span");
    topReading.className = "token-reading";
    topReading.textContent = reading;
    token.append(topReading);
  }
  const word = document.createElement("span");
  word.className = "token-word";
  word.textContent = wordText;
  token.append(word);
  container.append(token);
}

function createPage(pageIndex, textOverride) {
  const page = document.createElement("article");
  page.className = "book-page";
  page.lang = "ja";
  const copy = document.createElement("div");
  copy.className = "page-copy";
  const pageText = textOverride === undefined ? pages[pageIndex] : textOverride;
  const pageParagraphs = Array.isArray(pageText) ? pageText : pageText ? [pageText] : [];
  for (const segments of pageParagraphs) {
    if (!segments.length) continue;
    const paragraph = document.createElement("p");
    let tone = 0;
    for (const segment of segments) {
      addReadingToken(paragraph, segment.text, segment.reading, tone++);
    }
    copy.append(paragraph);
  }
  page.append(copy);
  if (pageParagraphs.some(paragraph => paragraph.length)) {
    const number = document.createElement("div");
    number.className = "page-number";
    number.textContent = pageIndex < 0 ? "99" :
      pageIndex === pages.length - 1 ? "最後" : String(pageIndex + 1);
    page.append(number);
  }
  return page;
}

function createTurnSheet(direction) {
  const sheet = document.createElement("div");
  sheet.className = `turn-sheet ${direction === "next" ? "forward" : "backward"}`;
  const front = createPage(direction === "next" ? currentPage + 1 : currentPage);
  front.classList.add("turn-face", "turn-front");
  const back = createPage(direction === "next" ? currentPage + 2 : currentPage - 1);
  back.classList.add("turn-face", "turn-back");
  sheet.append(front, back);
  return sheet;
}

function updateReader() {
  bookStage.replaceChildren(createPage(currentPage), createPage(currentPage + 1));
  bookStage.removeAttribute("data-dragging");
}

function prepareTurn(direction, pointerId, startX) {
  const width = bookStage.getBoundingClientRect().width;
  const leftIndex = direction === "next" ? currentPage : currentPage - 2;
  const rightIndex = direction === "next" ? currentPage + 3 : currentPage + 1;
  const sheet = createTurnSheet(direction);
  bookStage.replaceChildren(createPage(leftIndex), createPage(rightIndex), sheet);
  activeTurn = { direction, pointerId, startX, width, progress: 0, sheet };
  bookStage.dataset.dragging = "true";
  return activeTurn;
}

function setTurnProgress(turn, progress) {
  turn.progress = Math.max(0, Math.min(progress, 1));
  const angle = turn.progress * 180 * (turn.direction === "next" ? -1 : 1);
  turn.sheet.style.transform = `rotateY(${angle}deg)`;
}

function settleTurn(commit) {
  const turn = activeTurn;
  if (!turn || turn.settling) return;
  turn.settling = true;
  bookStage.removeAttribute("data-dragging");
  if (turn.pointerId !== undefined && bookStage.hasPointerCapture(turn.pointerId)) {
    bookStage.releasePointerCapture(turn.pointerId);
  }
  const shouldFlip = commit && turn.progress >= .28;
  turn.sheet.classList.add("settling");
  setTurnProgress(turn, shouldFlip ? 1 : 0);
  window.clearTimeout(turnTimer);
  turnTimer = window.setTimeout(() => {
    if (activeTurn !== turn) return;
    if (shouldFlip) currentPage += turn.direction === "next" ? 2 : -2;
    activeTurn = null;
    updateReader();
  }, shouldFlip ? 480 : 260);
}

function flipFromKeyboard(direction) {
  if (activeTurn) return;
  if (direction === "next" && currentPage + 2 >= pages.length) return;
  if (direction === "previous" && currentPage < 2) return;
  const turn = prepareTurn(direction, undefined, 0);
  setTurnProgress(turn, 1);
  settleTurn(true);
}

async function renderText() {
  if (isRendering) return false;
  const text = sourceText.value.trim();
  if (!text) {
    inputError.textContent = "Nhập nội dung trước khi đọc.";
    inputError.hidden = false;
    sourceText.focus();
    return false;
  }
  isRendering = true;
  const submitButton = inputForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  inputError.dataset.state = "loading";
  inputError.textContent = analyzerPromise ?
    "Analyzing…" : "Dictionary loading…";
  inputError.hidden = false;
  try {
    const analyzer = await getJapaneseAnalyzer();
    await document.fonts.load(`${fontSize}px "Mochiy Pop P One"`, text);
    const nextParagraphs = await analyzeText(text, analyzer);
    inputScreen.hidden = true;
    readerScreen.hidden = false;
    analyzedParagraphs = nextParagraphs;
    pages = makePages(analyzedParagraphs);
    currentPage = 0;
    updateReader();
    setMenuOpen(false);
    delete inputError.dataset.state;
    inputError.hidden = true;
    return true;
  } catch (error) {
    console.error("Unable to analyze Japanese text for Furigana.", error);
    readerScreen.hidden = true;
    inputScreen.hidden = false;
    delete inputError.dataset.state;
    inputError.textContent = window.location.protocol === "file:" ?
      "Hãy mở app qua máy chủ cục bộ (HTTP) để tải từ điển tiếng Nhật." :
      "Không tải được bộ phân tích tiếng Nhật. Hãy kiểm tra kết nối rồi thử lại.";
    inputError.hidden = false;
    return false;
  } finally {
    isRendering = false;
    submitButton.disabled = false;
  }
}

function repaginateFromCurrentPosition() {
  const anchor = (pages[currentPage] || []).map(paragraphText).join("").slice(0, 8);
  pages = makePages(analyzedParagraphs);
  const matchingPage = anchor ?
    pages.findIndex(page => page.map(paragraphText).join("").includes(anchor)) : 0;
  currentPage = Math.floor(Math.max(0, matchingPage) / 2) * 2;
  updateReader();
}

function setMenuOpen(open) {
  actionMenu.hidden = !open;
  menuButton.setAttribute("aria-expanded", String(open));
  menuButton.setAttribute("aria-label", open ? "Đóng menu" : "Mở menu");
}

function setMenuCorner(x, y) {
  const vertical = y < window.innerHeight / 2 ? "top" : "bottom";
  const horizontal = x < window.innerWidth / 2 ? "left" : "right";
  readerActions.dataset.corner = `${vertical}-${horizontal}`;
}

function syncToggle(button, enabled) {
  button.setAttribute("aria-pressed", String(enabled));
}

function connectToggle(button) {
  const enabled = button.getAttribute("aria-pressed") === "true";
  syncToggle(button, enabled);
  button.addEventListener("click", () => {
    const nextState = button.getAttribute("aria-pressed") !== "true";
    syncToggle(button, nextState);
    if (button === furiganaToggle) repaginateFromCurrentPosition();
    else updateReader();
  });
}

inputForm.addEventListener("submit", event => {
  event.preventDefault();
  renderText();
});
[furiganaToggle, vocabToggle].forEach(connectToggle);
bookStage.addEventListener("pointerdown", event => {
  if (activeTurn || event.button !== 0 || event.isPrimary === false) return;
  const bounds = bookStage.getBoundingClientRect();
  const edgeWidth = Math.min(56, bounds.width * .13);
  const position = event.clientX - bounds.left;
  const direction = position <= edgeWidth ? "previous" :
    position >= bounds.width - edgeWidth ? "next" : "";
  if (!direction || (direction === "previous" && currentPage < 2) ||
    (direction === "next" && currentPage + 2 >= pages.length)) return;

  event.preventDefault();
  prepareTurn(direction, event.pointerId, event.clientX);
  bookStage.setPointerCapture(event.pointerId);
});
bookStage.addEventListener("pointermove", event => {
  const turn = activeTurn;
  if (!turn || turn.pointerId !== event.pointerId || turn.settling) return;
  const distance = turn.direction === "next" ? turn.startX - event.clientX : event.clientX - turn.startX;
  setTurnProgress(turn, distance / (turn.width / 2));
});
bookStage.addEventListener("pointerup", event => {
  if (activeTurn && activeTurn.pointerId === event.pointerId) settleTurn(true);
});
bookStage.addEventListener("pointercancel", event => {
  if (activeTurn && activeTurn.pointerId === event.pointerId) settleTurn(false);
});
menuButton.addEventListener("pointerdown", event => {
  if (event.button !== 0 || event.isPrimary === false) return;
  menuPointer = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
});
document.addEventListener("pointermove", event => {
  const pointer = menuPointer;
  if (!pointer || pointer.pointerId !== event.pointerId) return;
  const deltaX = event.clientX - pointer.startX;
  const deltaY = event.clientY - pointer.startY;
  if (!pointer.moved && Math.hypot(deltaX, deltaY) < 7) return;
  pointer.moved = true;
  menuButton.classList.add("is-dragging");
  readerActions.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
});
document.addEventListener("pointerup", event => {
  const pointer = menuPointer;
  if (!pointer || pointer.pointerId !== event.pointerId) return;
  const releasedOnButton = menuButton.contains(document.elementFromPoint(event.clientX, event.clientY));
  menuPointer = null;
  menuButton.classList.remove("is-dragging");
  readerActions.style.transform = "";
  if (pointer.moved) {
    setMenuCorner(event.clientX, event.clientY);
    suppressMenuClick = releasedOnButton;
  }
});
document.addEventListener("pointercancel", event => {
  if (!menuPointer || menuPointer.pointerId !== event.pointerId) return;
  menuPointer = null;
  menuButton.classList.remove("is-dragging");
  readerActions.style.transform = "";
});
menuButton.addEventListener("click", event => {
  if (suppressMenuClick) {
    suppressMenuClick = false;
    event.preventDefault();
    return;
  }
  setMenuOpen(actionMenu.hidden);
});
document.getElementById("editText").addEventListener("click", () => {
  setMenuOpen(false);
  readerScreen.hidden = true;
  inputScreen.hidden = false;
  sourceText.focus();
});
function changeFontSize(change) {
  fontSize = Math.max(18, Math.min(42, fontSize + change));
  document.documentElement.style.setProperty("--reading-size", `${fontSize}px`);
  fontValue.textContent = `${fontSize} px`;
  document.getElementById("decreaseFont").disabled = fontSize === 18;
  document.getElementById("increaseFont").disabled = fontSize === 42;
  repaginateFromCurrentPosition();
}
document.getElementById("decreaseFont").addEventListener("click", () => changeFontSize(-2));
document.getElementById("increaseFont").addEventListener("click", () => changeFontSize(2));
document.addEventListener("click", event => {
  if (!readerActions.contains(event.target) && !actionMenu.hidden) setMenuOpen(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !actionMenu.hidden) setMenuOpen(false);
  if (readerScreen.hidden) return;
  if (event.key === "ArrowRight") {
    event.preventDefault();
    flipFromKeyboard("next");
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    flipFromKeyboard("previous");
  }
});
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  if (readerScreen.hidden) return;
  resizeTimer = window.setTimeout(() => {
    if (!readerScreen.hidden) repaginateFromCurrentPosition();
  }, 120);
});
