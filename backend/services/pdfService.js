const chromium = require("@sparticuz/chromium");
const puppeteerCore = require("puppeteer-core");
const puppeteer = require("puppeteer");
const { formatReferenceText } = require("../utils/referenceDisplay");

let browserInstance = null;

const getBrowser = async () => {
  try {
    if (browserInstance && browserInstance.connected) {
      return browserInstance;
    }

    browserInstance = null;

    if (process.env.NODE_ENV === "production") {
      const executablePath = await chromium.executablePath();

      browserInstance = await puppeteerCore.launch({
        args: chromium.args,
        defaultViewport: chromium.defaultViewport,
        executablePath,
        headless: chromium.headless,
      });

      console.log("🌍 Production Browser Started");
    } else {
      browserInstance = await puppeteer.launch({
        headless: true,
      });
    }

    browserInstance.on("disconnected", () => {
      browserInstance = null;
    });

    return browserInstance;
  } catch (error) {
    console.error("❌ BROWSER LAUNCH ERROR FULL:", {
      message: error.message,
      stack: error.stack,
    });

    browserInstance = null;
    throw new Error("The PDF browser could not start. Please try again.", { cause: error });
  }
};

const generatePdfFromHtml = async (html, options = {}) => {
  const browser = await getBrowser();
  let page;

  try {
    page = await browser.newPage();
    await page.setContent(options.formatReferences === false ? html : formatReferenceText(html), {
      waitUntil: "domcontentloaded",
    });

    await page.emulateMediaType(options.mediaType || "screen");

    if (page.evaluate) {
      await page.evaluate(async () => {
        if (document.fonts?.ready) {
          await document.fonts.ready;
        }
      });

      if (options.waitForImages) {
        await page.evaluate(async ({ requireImages, allowBrokenImages }) => {
          const images = Array.from(document.images || []);

          await Promise.all(
            images.map(async (image) => {
              try {
                if (!image.complete) {
                  await new Promise((resolve, reject) => {
                    image.addEventListener("load", resolve, { once: true });
                    image.addEventListener("error", reject, { once: true });
                  });
                }
                if (typeof image.decode === "function") await image.decode();
                if ((requireImages || allowBrokenImages) && image.naturalWidth < 1) {
                  throw new Error("A document image could not be rendered");
                }
              } catch (error) {
                if (!allowBrokenImages || requireImages) throw error;
                const optionalBlock = image.closest("[data-optional-artwork]");
                (optionalBlock || image).remove();
              }
            }),
          );
        }, {
          requireImages: options.requireImages === true,
          allowBrokenImages: options.allowBrokenImages === true,
        });
      }
    }

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });

    return pdfBuffer;
  } catch (error) {
    console.error("❌ PDF SERVICE ERROR FULL:", {
      message: error.message,
      stack: error.stack,
    });

    throw new Error("The PDF could not be generated. Please try again.", { cause: error });
  } finally {
    try {
      await page?.close();
    } catch (_) {}
  }
};

const closeBrowser = async () => {
  try {
    if (browserInstance) {
      await browserInstance.close();
      browserInstance = null;
    }
  } catch (error) {
    console.error("❌ CLOSE BROWSER ERROR:", {
      message: error.message,
      stack: error.stack,
    });

    browserInstance = null;
  }
};

module.exports = {
  generatePdfFromHtml,
  closeBrowser,
};
