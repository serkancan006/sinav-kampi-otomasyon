import fs from "node:fs/promises";
import path from "node:path";

const outputDir = path.resolve(process.cwd(), "output");

async function main() {
  const report = {
    generatedAt: new Date().toISOString(),
    outputDir,
    rootFiles: [],
    hasErrorReport: false,
    errorReportSummary: null,
    courses: []
  };

  if (!(await exists(outputDir))) {
    report.error = "output klasoru bulunamadi";
    await writeReport(report);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  report.rootFiles = await fs.readdir(outputDir);
  report.hasErrorReport = await exists(path.join(outputDir, "hata-raporu.json"));
  if (report.hasErrorReport) {
    report.errorReportSummary = JSON.parse(
      await fs.readFile(path.join(outputDir, "hata-raporu.json"), "utf8")
    );
    report.errorReportSummary = {
      generatedAt: report.errorReportSummary.generatedAt,
      totalErrors: report.errorReportSummary.totalErrors,
      affectedCourseCount: report.errorReportSummary.affectedCourseCount
    };
  }
  const rootEntries = await fs.readdir(outputDir, { withFileTypes: true });

  for (const entry of rootEntries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const courseDir = path.join(outputDir, entry.name);
    const course = {
      courseTitle: entry.name,
      hasCourseListJson: await exists(path.join(courseDir, "icerik-listesi.json")),
      hasCourseVideoTxt: await exists(path.join(courseDir, "video-linkleri.txt")),
      hasCourseVideoDetailTxt: await exists(path.join(courseDir, "video-linkleri-detay.txt")),
      hasCourseVideoDetailJson: await exists(path.join(courseDir, "video-linkleri-detay.json")),
      expectedLessons: 0,
      lessonDirs: 0,
      lessonsMissingFiles: [],
      lessonsVideoCountNotOne: [],
      docConsistencyIssues: [],
      summary: {}
    };

    const lessonEntries = (await fs.readdir(courseDir, { withFileTypes: true }))
      .filter((item) => item.isDirectory())
      .map((item) => item.name)
      .sort();

    course.lessonDirs = lessonEntries.length;

    const courseListPath = path.join(courseDir, "icerik-listesi.json");
    if (course.hasCourseListJson) {
      const expectedLessons = JSON.parse(await fs.readFile(courseListPath, "utf8"));
      course.expectedLessons = expectedLessons.length;
    }

    let totalVideoLinks = 0;
    let totalDocsFromMetadata = 0;
    let totalDocsOnDisk = 0;

    for (const lessonDirName of lessonEntries) {
      const lessonDir = path.join(courseDir, lessonDirName);
      const metadataPath = path.join(lessonDir, "metadata.json");
      const videoTxtPath = path.join(lessonDir, "video-linkleri.txt");
      const detailTxtPath = path.join(lessonDir, "video-linkleri-detay.txt");
      const detailJsonPath = path.join(lessonDir, "video-linkleri-detay.json");
      const docsDir = path.join(lessonDir, "dokumanlar");

      const missing = [];
      if (!(await exists(metadataPath))) missing.push("metadata");
      if (!(await exists(videoTxtPath))) missing.push("videoTxt");
      if (!(await exists(detailTxtPath))) missing.push("detailTxt");
      if (!(await exists(detailJsonPath))) missing.push("detailJson");
      if (missing.length > 0) {
        course.lessonsMissingFiles.push({ lessonDirName, missing });
      }

      const metadata = (await exists(metadataPath))
        ? JSON.parse(await fs.readFile(metadataPath, "utf8"))
        : null;
      const detailJson = (await exists(detailJsonPath))
        ? JSON.parse(await fs.readFile(detailJsonPath, "utf8"))
        : null;
      const videoTxtLinks = (await exists(videoTxtPath))
        ? (await fs.readFile(videoTxtPath, "utf8"))
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
      const docsOnDisk = (await exists(docsDir)) ? await fs.readdir(docsDir) : [];

      const videoCount = metadata?.videoLinks?.length ?? videoTxtLinks.length;
      totalVideoLinks += videoCount;
      if (videoCount !== 1) {
        course.lessonsVideoCountNotOne.push({
          lessonDirName,
          videoCount,
          metadataVideoCount: metadata?.videoLinks?.length ?? null,
          txtVideoCount: videoTxtLinks.length,
          detailJsonCount: Array.isArray(detailJson) ? detailJson.length : null
        });
      }

      const metadataDocCount = metadata?.documents?.length ?? 0;
      totalDocsFromMetadata += metadataDocCount;
      totalDocsOnDisk += docsOnDisk.length;

      const detailMismatch = Array.isArray(detailJson)
        ? detailJson.some(
            (item) =>
              item.courseTitle !== entry.name || item.lessonTitle !== metadata?.title
          )
        : false;

      if (metadataDocCount !== docsOnDisk.length || detailMismatch) {
        course.docConsistencyIssues.push({
          lessonDirName,
          metadataDocCount,
          docsOnDiskCount: docsOnDisk.length,
          metadataTitle: metadata?.title ?? null,
          detailMismatch
        });
      }
    }

    course.summary = {
      totalVideoLinks,
      totalDocsFromMetadata,
      totalDocsOnDisk
    };

    report.courses.push(course);
  }

  await writeReport(report);
  console.log(JSON.stringify(report, null, 2));
}

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function writeReport(report) {
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(
    path.join(outputDir, "dogrulama-raporu.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8"
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
