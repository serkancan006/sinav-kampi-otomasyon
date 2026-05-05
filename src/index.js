import fs from "node:fs/promises";
import path from "node:path";
import "dotenv/config";
import { chromium } from "playwright";

const CONFIG = {
  loginUrl: "https://sinavkampi.com.tr/login",
  studentUrl: "https://sinavkampi.com.tr/customer/ogrenci",
  outputDir: path.resolve(process.cwd(), "output"),
  headless: readBoolEnv("HEADLESS", false),
  slowMo: Number(process.env.SLOW_MO || 100),
  videoWaitMs: 10000,
  videoLoadTimeoutMs: Number(process.env.VIDEO_LOAD_TIMEOUT_MS || 65000),
  videoRetryClicks: Number(process.env.VIDEO_RETRY_CLICKS || 2),
  maxCourses: Number(process.env.MAX_COURSES || 0),
  maxLessonsPerCourse: Number(process.env.MAX_LESSONS_PER_COURSE || 0),
  courseLinkSelector: "a[href*='/customer/videodersler/']",
  lessonLinkSelector: ".video-link",
  documentButtonSelector: ".dokuman-btn[dokuman-data]",
  documentExtensions: [
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
    ".zip",
    ".rar",
    ".jpg",
    ".jpeg",
    ".png"
  ]
};

async function main() {
  const email = process.env.SINAV_KAMPI_EMAIL;
  const password = process.env.SINAV_KAMPI_PASSWORD;

  if (!email || !password) {
    throw new Error(
      "SINAV_KAMPI_EMAIL ve SINAV_KAMPI_PASSWORD ortam degiskenleri gerekli."
    );
  }

  await fs.mkdir(CONFIG.outputDir, { recursive: true });

  const browser = await chromium.launch({
    headless: CONFIG.headless,
    slowMo: CONFIG.slowMo
  });

  const context = await browser.newContext({
    acceptDownloads: true
  });

  const page = await context.newPage();
  const globalVideoLinks = new Set();
  const globalVideoEntries = [];
  const globalCourseReports = [];
  const runErrors = [];

  page.on("response", async (response) => {
    const url = response.url();
    if (url.includes(".m3u8")) {
      globalVideoLinks.add(url);
    }
  });

  try {
    await login(page, email, password);
    await safeGoto(page, CONFIG.studentUrl);

    const courses = limitItems(await discoverCourses(page), CONFIG.maxCourses);
    console.log(`Toplam ${courses.length} egitim bulundu.`);

    for (const [courseIndex, course] of courses.entries()) {
      console.log(`[${courseIndex + 1}/${courses.length}] Egitim: ${course.title}`);
      try {
        await processCourse({
          browser,
          context,
          course,
          globalVideoLinks,
          globalVideoEntries,
          globalCourseReports,
          runErrors
        });
      } catch (error) {
        pushRunError(runErrors, {
          level: "course",
          stage: "processCourse",
          courseTitle: course.title,
          courseHref: course.href,
          message: serializeError(error)
        });
      }
    }

    await writeLines(
      path.join(CONFIG.outputDir, "tum-video-linkleri.txt"),
      [...globalVideoLinks].sort()
    );
    await writeVideoReports(CONFIG.outputDir, globalVideoEntries, "tum-video-linkleri-detay");
    await writeJson(
      path.join(CONFIG.outputDir, "tum-egitimler-detayli.json"),
      globalCourseReports
    );
    await writeJson(
      path.join(CONFIG.outputDir, "hata-raporu.json"),
      buildErrorReport(runErrors, globalCourseReports)
    );
  } finally {
    await browser.close();
  }
}

async function login(page, email, password) {
  await page.goto(CONFIG.loginUrl, { waitUntil: "domcontentloaded" });

  const emailInput = page.locator(
    "input[type='email'], input[name*='mail' i], input[placeholder*='mail' i], input[name='username']"
  ).first();
  const passwordInput = page.locator(
    "input[type='password'], input[name*='password' i], input[placeholder*='ifre' i]"
  ).first();

  await emailInput.waitFor({ state: "visible", timeout: 20000 });
  await emailInput.fill(email);
  await passwordInput.fill(password);

  const loginButton = page.locator(
    "button:has-text('Giriş Yap'), button:has-text('Giris Yap'), input[type='submit'], button[type='submit']"
  ).first();

  await Promise.all([
    page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {}),
    loginButton.click()
  ]);
}

async function discoverCourses(page) {
  const rawCourses = await page.evaluate((selector) => {
    const normalize = (value) => (value || "").replace(/\s+/g, " ").trim();
    return [...document.querySelectorAll(selector)].map((element) => ({
      title: normalize(element.textContent).replace(/^play_arrow\s*/i, ""),
      href: element.href
    }));
  }, CONFIG.courseLinkSelector);

  const unique = dedupeBy(rawCourses, (item) => `${item.title}__${item.href}`);

  return unique.filter((item) => {
    const title = item.title.toLowerCase();
    return (
      title.length > 2 &&
      !title.includes("cikis") &&
      !title.includes("profil") &&
      !title.includes("ayar")
    );
  });
}

async function processCourse({
  browser,
  context,
  course,
  globalVideoLinks,
  globalVideoEntries,
  globalCourseReports,
  runErrors
}) {
  const courseDir = path.join(CONFIG.outputDir, sanitizeName(course.title));
  await fs.mkdir(courseDir, { recursive: true });

  const page = await context.newPage();
  const courseVideoLinks = new Set();
  const courseVideoEntries = [];
  const courseContentReport = [];

  page.on("response", async (response) => {
    const url = response.url();
    if (url.includes(".m3u8")) {
      courseVideoLinks.add(url);
      globalVideoLinks.add(url);
    }
  });

  try {
    await safeGoto(page, course.href);

    const lessons = limitItems(
      await discoverLessons(page),
      CONFIG.maxLessonsPerCourse
    );
    await writeJson(path.join(courseDir, "icerik-listesi.json"), lessons);

    for (const [lessonIndex, lesson] of lessons.entries()) {
      const lessonName = `${String(lessonIndex + 1).padStart(3, "0")} - ${sanitizeName(lesson.title)}`;
      const lessonDir = path.join(courseDir, lessonName);
      await fs.mkdir(lessonDir, { recursive: true });

      console.log(`  - ${lesson.title}`);

      try {
        const lessonResult = await withRetries(
          () => openLesson(browser, context, page.url(), lesson),
          2
        );
        for (const videoUrl of lessonResult.videoLinks) {
          courseVideoLinks.add(videoUrl);
          globalVideoLinks.add(videoUrl);
        }

        const lessonVideoEntries = lessonResult.videoLinks.map((url) => ({
          courseTitle: course.title,
          lessonTitle: lesson.title,
          lessonVideoId: lesson.videoId || null,
          lessonElementId: lesson.id || null,
          url
        }));
        courseVideoEntries.push(...lessonVideoEntries);
        globalVideoEntries.push(...lessonVideoEntries);

        await writeLines(
          path.join(lessonDir, "video-linkleri.txt"),
          lessonResult.videoLinks
        );
        await writeVideoReports(lessonDir, lessonVideoEntries, "video-linkleri-detay");

        await writeJson(path.join(lessonDir, "metadata.json"), {
          title: lesson.title,
          href: lesson.href,
          openedUrl: lessonResult.finalUrl,
          videoLinks: lessonResult.videoLinks,
          documents: lessonResult.documents,
          error: null
        });

        courseContentReport.push({
          id: lesson.id || null,
          videoId: lesson.videoId || null,
          educationId: lesson.educationId || null,
          educationTitle: lesson.educationTitle || course.title,
          title: lesson.title,
          videoLink: lessonResult.videoLinks[0] || null,
          videoLinks: lessonResult.videoLinks,
          documents: lessonResult.documents || [],
          error: null
        });

      } catch (error) {
        const errorMessage = serializeError(error);
        pushRunError(runErrors, {
          level: "lesson",
          stage: "openLesson",
          courseTitle: course.title,
          courseHref: course.href,
          lessonTitle: lesson.title,
          lessonId: lesson.id || null,
          lessonVideoId: lesson.videoId || null,
          outputDir: lessonDir,
          message: errorMessage
        });

        await writeLines(path.join(lessonDir, "video-linkleri.txt"), []);
        await writeVideoReports(lessonDir, [], "video-linkleri-detay");
        await writeJson(path.join(lessonDir, "metadata.json"), {
          title: lesson.title,
          href: lesson.href,
          openedUrl: null,
          videoLinks: [],
          documents: lesson.documents || [],
          error: errorMessage
        });

        courseContentReport.push({
          id: lesson.id || null,
          videoId: lesson.videoId || null,
          educationId: lesson.educationId || null,
          educationTitle: lesson.educationTitle || course.title,
          title: lesson.title,
          videoLink: null,
          videoLinks: [],
          documents: lesson.documents || [],
          error: errorMessage
        });
      }
    }

    await writeLines(
      path.join(courseDir, "video-linkleri.txt"),
      [...courseVideoLinks].sort()
    );
    await writeVideoReports(courseDir, courseVideoEntries, "video-linkleri-detay");
    await writeJson(
      path.join(courseDir, "icerik-video-listesi.json"),
      courseContentReport
    );
    globalCourseReports.push({
      title: course.title,
      href: course.href,
      contentCount: courseContentReport.length,
      contents: courseContentReport
    });
  } finally {
    await page.close();
  }
}

async function discoverLessons(page) {
  const rawLessons = await page.evaluate(({ lessonSelector, documentSelector }) => {
    const normalize = (value) => (value || "").replace(/\s+/g, " ").trim();
    return [...document.querySelectorAll(lessonSelector)].map((element) => {
      const docButtons = [...element.querySelectorAll(documentSelector)];
      return {
        id: element.id || null,
        videoId: element.getAttribute("videoid"),
        channelId: (element.id || "").replace(/^video-/, "") || null,
        educationId: element.getAttribute("egitimid"),
        educationTitle: element.getAttribute("egitimadi"),
        title: normalize(element.getAttribute("videoadi") || element.childNodes[0]?.textContent || element.textContent),
        documents: docButtons.map((button, index) => ({
          title: `${normalize(element.getAttribute("videoadi") || element.textContent)} - Dokuman ${index + 1}`,
          href: button.getAttribute("dokuman-data")
        }))
      };
    });
  }, {
    lessonSelector: CONFIG.lessonLinkSelector,
    documentSelector: CONFIG.documentButtonSelector
  });

  return dedupeBy(rawLessons, (item) => `${item.title}__${item.videoId || item.id || ""}`);
}

async function openLesson(browser, context, courseUrl, lesson) {
  const page = await context.newPage();
  const networkEvents = [];
  let captureEnabled = true;

  page.on("response", async (response) => {
    const url = response.url();
    if (
      captureEnabled &&
      (url.includes(".m3u8") ||
        url.includes("hls-master") ||
        url.includes("/channels/embed/"))
    ) {
      networkEvents.push({
        url,
        timestamp: Date.now()
      });
    }
  });

  try {
    await page.goto(courseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

    const target = lesson.id
      ? page.locator(`#${cssEscape(lesson.id)}`)
      : page.locator(CONFIG.lessonLinkSelector).filter({ hasText: lesson.title }).first();

    await target.waitFor({ state: "visible", timeout: 15000 });
    const targetWasInitiallySelected = await target.evaluate((element) =>
      element.classList.contains("highlight")
    );

    if (!targetWasInitiallySelected) {
      await activateLessonTarget(page, target, lesson, networkEvents);
    }

    captureEnabled = false;

    const videoLinks = await collectVideoLinksWithFallback(page, lesson, networkEvents);

    return {
      finalUrl: page.url(),
      videoLinks,
      documents: lesson.documents || []
    };
  } finally {
    await page.close();
  }
}

async function discoverDocuments(page) {
  return page.evaluate((extensions) => {
    const normalize = (value) => (value || "").replace(/\s+/g, " ").trim();
    const lowerExtensions = extensions.map((item) => item.toLowerCase());
    const items = [];

    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = anchor.href || anchor.getAttribute("href");
      if (!href) {
        continue;
      }

      const absoluteHref = href.startsWith("http")
        ? href
        : new URL(href, window.location.origin).href;

      const lowerHref = absoluteHref.toLowerCase();
      const looksLikeDocument =
        lowerExtensions.some((extension) => lowerHref.includes(extension)) ||
        anchor.hasAttribute("download");

      if (!looksLikeDocument) {
        continue;
      }

      const text = normalize(anchor.textContent) || absoluteHref.split("/").pop() || "dokuman";
      items.push({
        title: text,
        href: absoluteHref
      });
    }

    return items;
  }, CONFIG.documentExtensions);
}

async function writeLines(filePath, lines) {
  await fs.writeFile(filePath, `${lines.join("\n")}\n`, "utf8");
}

async function writeJson(filePath, value) {
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeVideoReports(baseDir, entries, baseName) {
  const uniqueEntries = dedupeBy(
    entries,
    (item) => `${item.courseTitle}__${item.lessonTitle}__${item.url}`
  );

  const txtLines = uniqueEntries.map((item, index) => {
    return [
      `${index + 1}. Egitim: ${item.courseTitle}`,
      `Icerik: ${item.lessonTitle}`,
      `Link: ${item.url}`,
      ""
    ].join("\n");
  });

  await fs.writeFile(
    path.join(baseDir, `${baseName}.txt`),
    txtLines.join("\n"),
    "utf8"
  );

  await writeJson(path.join(baseDir, `${baseName}.json`), uniqueEntries);
}

function dedupeBy(items, getKey) {
  const seen = new Set();
  const results = [];

  for (const item of items) {
    const key = getKey(item);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    results.push(item);
  }

  return results;
}

function sanitizeName(value) {
  return value
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function readBoolEnv(name, defaultValue) {
  const value = process.env[name];
  if (value == null) {
    return defaultValue;
  }

  return ["1", "true", "yes"].includes(String(value).toLowerCase());
}

function cssEscape(value) {
  return value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, "\\$1");
}

function limitItems(items, limit) {
  if (!limit || limit < 1) {
    return items;
  }

  return items.slice(0, limit);
}

function selectRelevantVideoLinks(capturedLinks) {
  const unique = dedupeBy(capturedLinks, (item) => item);
  if (unique.length === 0) {
    return [];
  }

  return [unique[unique.length - 1]];
}

async function safeGoto(page, url) {
  await withRetries(async () => {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  }, 2);
}

async function withRetries(task, retries = 1, delayMs = 1500) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (attempt === retries) {
        break;
      }
      await wait(delayMs * (attempt + 1));
    }
  }
  throw lastError;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serializeError(error) {
  if (!error) {
    return "Bilinmeyen hata";
  }
  if (typeof error === "string") {
    return error;
  }
  return error.message || String(error);
}

async function activateLessonTarget(page, target, lesson, networkEvents) {
  for (let attempt = 0; attempt <= CONFIG.videoRetryClicks; attempt += 1) {
    networkEvents.length = 0;
    await Promise.allSettled([
      page.waitForLoadState("domcontentloaded", { timeout: 15000 }),
      page.waitForLoadState("networkidle", { timeout: 20000 }),
      target.click()
    ]);

    if (lesson.id) {
      await page
        .waitForFunction(
          (id) => {
            const element = document.getElementById(id);
            return Boolean(element && element.classList.contains("highlight"));
          },
          lesson.id,
          { timeout: 15000 }
        )
        .catch(() => {});
    }

    const collected = await collectVideoLinksWithFallback(page, lesson, networkEvents, true);
    if (collected.length > 0) {
      networkEvents.length = 0;
      networkEvents.push(...collected.map((url) => ({ url, timestamp: Date.now() })));
      return;
    }

    await wait(1500 * (attempt + 1));
  }
}

async function collectVideoLinksWithFallback(page, lesson, networkEvents, quickCheck = false) {
  const timeoutMs = quickCheck ? Math.min(CONFIG.videoLoadTimeoutMs, 20000) : CONFIG.videoLoadTimeoutMs;
  let deadline = Date.now() + timeoutMs;
  let extendedForHlsMaster = false;

  while (Date.now() < deadline) {
    const selected = selectRelevantVideoLinksForLesson(lesson, networkEvents);
    if (selected.length > 0) {
      return selected;
    }

    const performanceSignals = await getPerformanceVideoSignals(page, lesson);
    if (performanceSignals.m3u8Links.length > 0) {
      return selectRelevantVideoLinks(performanceSignals.m3u8Links);
    }

    if (performanceSignals.hasHlsMaster && !extendedForHlsMaster) {
      deadline += 30000;
      extendedForHlsMaster = true;
    }

    await wait(1500);
  }

  const finalPerformanceSignals = await getPerformanceVideoSignals(page, lesson);
  return selectRelevantVideoLinks([
    ...networkEvents.map((item) => item.url),
    ...finalPerformanceSignals.m3u8Links
  ]);
}

async function getPerformanceVideoSignals(page, lesson) {
  return page
    .evaluate((channelId) => {
      const resourceNames = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name);
      const lastChannelIndex = channelId
        ? resourceNames.reduce((lastIndex, name, index) => {
            return name.includes(`/channels/embed/${channelId}`) ? index : lastIndex;
          }, -1)
        : -1;
      const scopedResources =
        lastChannelIndex >= 0 ? resourceNames.slice(lastChannelIndex) : resourceNames;
      return {
        m3u8Links: scopedResources.filter((name) => name.includes(".m3u8")),
        hasHlsMaster: scopedResources.some((name) => name.includes("hls-master"))
      };
    }, lesson.channelId)
    .catch(() => ({ m3u8Links: [], hasHlsMaster: false }));
}

function selectRelevantVideoLinksForLesson(lesson, networkEvents) {
  const urls = networkEvents.map((item) => item.url);
  const channelMarker = lesson.channelId
    ? `/channels/embed/${lesson.channelId}`
    : null;

  if (!channelMarker) {
    return selectRelevantVideoLinks(urls);
  }

  const lastChannelIndex = urls.reduce((lastIndex, url, index) => {
    return url.includes(channelMarker) ? index : lastIndex;
  }, -1);

  if (lastChannelIndex < 0) {
    return [];
  }

  const scoped = urls.slice(lastChannelIndex + 1).filter((url) => url.includes(".m3u8"));
  return selectRelevantVideoLinks(scoped);
}

function pushRunError(runErrors, partialError) {
  if (!Array.isArray(runErrors)) {
    return;
  }

  runErrors.push({
    timestamp: new Date().toISOString(),
    ...partialError
  });
}

function buildErrorReport(runErrors, globalCourseReports) {
  const courses = dedupeBy(
    globalCourseReports.map((item) => item.title),
    (item) => item
  );

  return {
    generatedAt: new Date().toISOString(),
    totalErrors: runErrors.length,
    affectedCourseCount: dedupeBy(
      runErrors.map((item) => item.courseTitle).filter(Boolean),
      (item) => item
    ).length,
    processedCourseCount: courses.length,
    errors: runErrors
  };
}


main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
