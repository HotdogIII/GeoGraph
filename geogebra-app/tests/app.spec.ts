import { test, expect } from "@playwright/test";

test("loads core UI", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("graph-canvas")).toBeVisible();
  await expect(page.getByTestId("coords-display")).toBeVisible();
});

test("adds and removes graphs", async ({ page }) => {
  await page.goto("/");
  const addButton = page.getByTestId("add-graph");
  await addButton.click();
  await addButton.click();

  const graphItems = page.getByTestId("graph-item");
  await expect(graphItems).toHaveCount(2);

  const removeButtons = page.getByTestId("graph-remove");
  await removeButtons.first().click();
  await expect(page.getByTestId("graph-item")).toHaveCount(1);
});

test("sidebar toggle and table window", async ({ page }) => {
  await page.goto("/");

  const layout = page.getByTestId("layout");
  const sidebarToggle = page.getByTestId("sidebar-toggle");
  await sidebarToggle.click();
  await expect(layout).toHaveClass(/sidebar-collapsed/);
  await sidebarToggle.click();
  await expect(layout).not.toHaveClass(/sidebar-collapsed/);

  const tableToggle = page.getByTestId("table-toggle");
  await tableToggle.click();
  await expect(page.getByTestId("table-panel")).toBeVisible();
  await tableToggle.click();
  await expect(page.getByTestId("table-panel")).toBeHidden();
});

test("creates sliders for custom variables and updates ranges", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("add-graph").click();

  const exprInput = page.getByLabel("y =");
  await exprInput.fill("a*x + b");

  await expect(page.getByTestId("param-block-a")).toBeVisible();
  await expect(page.getByTestId("param-block-b")).toBeVisible();

  const minA = page.getByTestId("param-min-a");
  const maxA = page.getByTestId("param-max-a");
  await minA.fill("0");
  await maxA.fill("5");

  await expect(page.getByTestId("param-range-a")).toHaveAttribute("min", "0");
  await expect(page.getByTestId("param-range-a")).toHaveAttribute("max", "5");
});

test("fullscreen shows draggable overlays and can reset view", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("add-graph").click();

  const exprInput = page.getByLabel("y =");
  await exprInput.fill("a*x + b");

  await page.getByRole("button", { name: "Vollbild" }).click();
  await expect(page.getByTestId("param-overlay")).toBeVisible();
  await expect(page.getByTestId("terms-overlay")).toBeVisible();

  const paramHandle = page.getByTestId("param-handle");
  const before = await paramHandle.boundingBox();
  if (before) {
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + 80, before.y + 40);
    await page.mouse.up();
  }

  await page.getByTestId("fullscreen-reset").click();

  await page.getByRole("button", { name: "Vollbild beenden" }).click();
  await expect(page.getByTestId("param-overlay")).toBeHidden();
});

test("curve fit creates an expression", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("add-graph").click();

  await page.getByRole("checkbox", { name: "Schnittpunkte" }).check({ force: true });
  await page.getByRole("checkbox", { name: "Marker" }).check({ force: true });

  // enable point mode
  await page.getByTestId("point-mode").check({ force: true });

  const canvas = page.getByTestId("graph-canvas");
  const box = await canvas.boundingBox();
  if (box) {
    await page.mouse.click(box.x + 50, box.y + 50);
    await page.mouse.click(box.x + 150, box.y + 120);
    await page.mouse.click(box.x + 250, box.y + 80);
  }

  await page.getByLabel("Funktionstyp").selectOption("linear");
  await page.getByRole("button", { name: "Funktion erstellen" }).click();

  const exprInput = page.getByLabel("y =");
  await expect(exprInput).not.toHaveValue("");
});

test("table window opens and renders rows", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("add-graph").click();

  await page.getByTestId("table-toggle").click();
  const table = page.getByTestId("table-panel");
  await expect(table).toBeVisible();
  const rows = await table.locator("tbody tr").count();
  expect(rows).toBeGreaterThan(0);
});
