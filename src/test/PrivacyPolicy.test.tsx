import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import PrivacyPolicy from "../views/PrivacyPolicy";

describe("PrivacyPolicy", () => {
  it("renders Privacy Policy title and section headings", () => {
    render(
      <MemoryRouter>
        <PrivacyPolicy />
      </MemoryRouter>
    );

    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByText("Privacy Policy")).toBeInTheDocument();
    expect(screen.getByText("Enterprise Access & Data Protection Notice")).toBeInTheDocument();
    expect(screen.getByText("1. Overview & Purpose")).toBeInTheDocument();
    expect(screen.getByText("2. Data We Collect")).toBeInTheDocument();
    expect(screen.getByText("Widget Snapshots (On-Device):")).toBeInTheDocument();
    expect(screen.getByText("Full-timer Credential Vault:")).toBeInTheDocument();
    expect(screen.getByText("3. How Data Is Used")).toBeInTheDocument();
    expect(screen.getByText("4. Role-Based Access Control")).toBeInTheDocument();
    expect(screen.getByText("5. Account Provisioning & Deletion")).toBeInTheDocument();
    expect(screen.getByText("6. Security & Data Retention")).toBeInTheDocument();
    expect(screen.getByText("7. Contact Information")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /help & support/i })).toHaveAttribute("href", "/support");
  });

  it("does not promise a vault audit log the app never writes", () => {
    render(
      <MemoryRouter>
        <PrivacyPolicy />
      </MemoryRouter>
    );

    expect(screen.queryByText(/append-only audit log/i)).toBeNull();
    expect(screen.getByText(/Entries are retained until deleted or rotated/)).toBeInTheDocument();

    const docsHtml = readFileSync(join(process.cwd(), "docs", "privacy.html"), "utf8");
    const mobileLocale = readFileSync(
      join(process.cwd(), "apps", "mobile", "src", "locales", "en.json"),
      "utf8"
    );

    expect(docsHtml).not.toMatch(/append-only audit log/i);
    expect(mobileLocale).not.toMatch(/append-only audit log/i);
    expect(docsHtml).toMatch(/Entries are retained until a Full-timer deletes or rotates them/);
    expect(mobileLocale).toMatch(/Entries are retained until deleted or rotated/);
  });

  it("navigates back to home when Back to Application button is clicked", () => {
    render(
      <MemoryRouter initialEntries={["/privacy"]}>
        <Routes>
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/" element={<div>Home View</div>} />
        </Routes>
      </MemoryRouter>
    );

    const backButton = screen.getByRole("button", { name: /back to application/i });
    expect(backButton).toBeInTheDocument();

    fireEvent.click(backButton);
    expect(screen.getByText("Home View")).toBeInTheDocument();
  });

  it("gives header navigation controls 44px touch targets, wraps on mobile, and keeps focus rings", () => {
    render(
      <MemoryRouter>
        <PrivacyPolicy />
      </MemoryRouter>
    );

    const backButton = screen.getByRole("button", { name: /back to application/i });
    const supportLink = screen.getByRole("link", { name: /help & support/i });
    const navBar = backButton.parentElement;

    expect(navBar).toHaveClass("flex-wrap", "gap-3");
    expect(backButton).toHaveAttribute("type", "button");
    expect(backButton).toHaveClass("min-h-[44px]", "inline-flex", "items-center", "focus-visible:ring-2");
    expect(supportLink).toHaveClass("min-h-[44px]", "inline-flex", "items-center", "focus-visible:ring-2");
  });
});
