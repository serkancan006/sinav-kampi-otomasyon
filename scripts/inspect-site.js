import "dotenv/config";
import { chromium } from "playwright";

async function main() {
  const email = process.env.SINAV_KAMPI_EMAIL;
  const password = process.env.SINAV_KAMPI_PASSWORD;

  if (!email || !password) {
    throw new Error("SINAV_KAMPI_EMAIL ve SINAV_KAMPI_PASSWORD gerekli.");
  }

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto("https://sinavkampi.com.tr/login", { waitUntil: "domcontentloaded" });
  console.log("LOGIN_URL", page.url());

  const formInfo = await page.evaluate(() => {
    return [...document.querySelectorAll("input, button, a")]
      .slice(0, 80)
      .map((el) => ({
        tag: el.tagName,
        type: el.getAttribute("type"),
        name: el.getAttribute("name"),
        id: el.id,
        text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
        placeholder: el.getAttribute("placeholder"),
        href: el.getAttribute("href")
      }));
  });
  console.log("LOGIN_ELEMENTS", JSON.stringify(formInfo, null, 2));

  await page.locator("input[type='email'], input[name*='mail' i], input[name='Email']").first().fill(email);
  await page.locator("input[type='password']").first().fill(password);
  await Promise.all([
    page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {}),
    page.locator("button[type='submit'], input[type='submit'], button:has-text('Giriş Yap'), button:has-text('Giris Yap')").first().click()
  ]);

  console.log("AFTER_LOGIN_URL", page.url());
  await page.goto("https://sinavkampi.com.tr/customer/ogrenci", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
  console.log("STUDENT_URL", page.url());

  const pageSummary = await page.evaluate(() => {
    const normalize = (v) => (v || "").replace(/\s+/g, " ").trim();
    return {
      title: document.title,
      headings: [...document.querySelectorAll("h1,h2,h3,h4")].map((el) => normalize(el.textContent)).filter(Boolean).slice(0, 20),
      links: [...document.querySelectorAll("a[href]")]
        .map((el) => ({
          text: normalize(el.textContent).slice(0, 120),
          href: el.href,
          className: el.className
        }))
        .filter((x) => x.text)
        .slice(0, 120)
    };
  });
  console.log("STUDENT_PAGE", JSON.stringify(pageSummary, null, 2));

  await page.goto("https://sinavkampi.com.tr/customer/videodersler/1041", {
    waitUntil: "domcontentloaded"
  });
  await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});

  const courseSummary = await page.evaluate(() => {
    const normalize = (v) => (v || "").replace(/\s+/g, " ").trim();
    return {
      title: document.title,
      headings: [...document.querySelectorAll("h1,h2,h3,h4,h5")].map((el) => normalize(el.textContent)).filter(Boolean).slice(0, 20),
      links: [...document.querySelectorAll("a[href]")]
        .map((el) => ({
          text: normalize(el.textContent).slice(0, 150),
          href: el.href,
          className: el.className
        }))
        .filter((x) => x.text)
        .slice(0, 200)
    };
  });
  console.log("COURSE_PAGE", JSON.stringify(courseSummary, null, 2));

  const lessonDetails = await page.evaluate(() => {
    const normalize = (v) => (v || "").replace(/\s+/g, " ").trim();
    return [...document.querySelectorAll(".video-link")]
      .slice(0, 5)
      .map((el) => ({
        text: normalize(el.textContent),
        href: el.getAttribute("href"),
        onclick: el.getAttribute("onclick"),
        dataset: { ...el.dataset },
        html: el.outerHTML
      }));
  });
  console.log("LESSON_DETAILS", JSON.stringify(lessonDetails, null, 2));

  const captured = [];
  page.on("response", (response) => {
    const url = response.url();
    if (url.includes(".m3u8") || url.includes("dyntube") || url.includes("video")) {
      captured.push(url);
    }
  });

  await page.locator(".video-link").nth(1).click();
  await page.waitForTimeout(12000);

  const afterClick = await page.evaluate(() => {
    const player = document.querySelector("video");
    return {
      currentUrl: window.location.href,
      videoSrc: player?.getAttribute("src") || player?.currentSrc || null,
      iframeSrcs: [...document.querySelectorAll("iframe")].map((x) => x.src),
      htmlMatches: [...document.documentElement.outerHTML.matchAll(/https?:\/\/[^\s"'<>]+/g)]
        .map((m) => m[0])
        .filter((x) => x.includes("m3u8") || x.includes("dyntube"))
        .slice(0, 50)
    };
  });
  console.log("AFTER_CLICK", JSON.stringify(afterClick, null, 2));
  console.log("CAPTURED_URLS", JSON.stringify(captured.slice(0, 100), null, 2));

  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
