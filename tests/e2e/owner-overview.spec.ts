import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

function required(key: string) {
  const value = process.env[key];
  if (!value) throw new Error(`Set ${key} for the development Overview test.`);
  return value;
}

async function signIn(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(required(`OVERVIEW_TEST_${role}_EMAIL`));
  await page
    .getByLabel("Password", { exact: true })
    .fill(required(`OVERVIEW_TEST_${role}_PASSWORD`));
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.beforeEach(() => {
  test.skip(process.env.OVERVIEW_E2E !== "1", "Opt in against the development Supabase project.");
  expect(required("NEXT_PUBLIC_SUPABASE_URL")).toBe(required("OVERVIEW_TEST_DEV_URL"));
});

test("owner filters the overview and can use it at both desktop widths and themes", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await signIn(page, "OWNER");
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(page.getByText("Gross margin", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sales by hour" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Top sellers" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent sales" })).toBeVisible();
  await page.getByLabel("Date range", { exact: true }).selectOption("7d");
  const branch = required("OVERVIEW_TEST_BRANCH_ID");
  await page.getByLabel("Branch", { exact: true }).selectOption(branch);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(new RegExp(`range=7d&branch=${branch}`));
  await expect(page.getByLabel("Branch", { exact: true })).toHaveValue(branch);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("owner-overview.csv");
  expect(await readFile(await download.path(), "utf8")).toContain('"Transactions"');
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    for (const dark of [false, true]) {
      await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
      await page.evaluate(
        (useDark) => document.documentElement.classList.toggle("dark", useDark),
        dark,
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({
        path: info.outputPath(`overview-${width}-${dark ? "dark" : "light"}.png`),
        fullPage: true,
      });
    }
  }
  expect(errors).toEqual([]);
});

test("manager can see branch totals without margin", async ({ page }) => {
  await signIn(page, "MANAGER");
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(page.getByLabel("Branch", { exact: true })).toBeDisabled();
  await expect(page.getByText("Gross margin", { exact: true })).toHaveCount(0);
});

test("cashier is redirected away from the overview", async ({ page }) => {
  await signIn(page, "CASHIER");
  await expect(page).toHaveURL(/\/pos(?:\/|$)/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/pos(?:\/|$)/);
});
