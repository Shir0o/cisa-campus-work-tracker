import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import Support from "../views/Support";
import { useAuth } from "../components/AuthProvider";

vi.mock("../components/AuthProvider", () => ({ useAuth: vi.fn() }));

const mockUseAuth = vi.mocked(useAuth);

describe("Support Component", () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({ user: null } as ReturnType<typeof useAuth>);
  });

  it("renders Support title, contact details, FAQs, and system compatibility", () => {
    render(
      <MemoryRouter>
        <Support />
      </MemoryRouter>
    );

    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByText("App Support & Help Center")).toBeInTheDocument();
    expect(screen.getByText("CISA Campus Work Tracker Support & Documentation")).toBeInTheDocument();
    expect(screen.getByText("Contact Support")).toBeInTheDocument();
    expect(screen.getAllByText("yilongwang05@gmail.com").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Frequently Asked Questions")).toBeInTheDocument();
    expect(screen.getByText("How do I access my account?")).toBeInTheDocument();
    expect(screen.getByText("What are the user roles?")).toBeInTheDocument();
    expect(screen.getByText("System Compatibility")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /privacy policy/i })).toHaveAttribute("href", "/privacy");
  });

  it("hides the auth-gated Help link for signed-out visitors", () => {
    render(
      <MemoryRouter>
        <Support />
      </MemoryRouter>
    );

    expect(screen.queryByRole("link", { name: /^help$/i })).toBeNull();
  });

  it("shows the Help link for signed-in users", () => {
    mockUseAuth.mockReturnValue({ user: { uid: "user-1" } } as ReturnType<typeof useAuth>);

    render(
      <MemoryRouter>
        <Support />
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: /^help$/i })).toHaveAttribute("href", "/help");
  });

  it("gives header navigation controls 44px touch targets and wraps them on mobile", () => {
    mockUseAuth.mockReturnValue({ user: { uid: "user-1" } } as ReturnType<typeof useAuth>);
    render(
      <MemoryRouter>
        <Support />
      </MemoryRouter>
    );

    const backButton = screen.getByRole("button", { name: /back to application/i });
    const helpLink = screen.getByRole("link", { name: /^help$/i });
    const privacyLink = screen.getByRole("link", { name: /privacy policy/i });
    const navBar = backButton.parentElement;

    expect(navBar).toHaveClass("flex-wrap", "gap-3");
    expect(backButton).toHaveAttribute("type", "button");
    expect(backButton).toHaveClass("min-h-[44px]", "inline-flex", "items-center", "focus-visible:ring-2");
    expect(helpLink).toHaveClass("min-h-[44px]", "inline-flex", "items-center", "focus-visible:ring-2");
    expect(privacyLink).toHaveClass("min-h-[44px]", "inline-flex", "items-center", "focus-visible:ring-2");
  });

  it("navigates back to home when Back to Application button is clicked", () => {
    render(
      <MemoryRouter initialEntries={["/support"]}>
        <Routes>
          <Route path="/support" element={<Support />} />
          <Route path="/" element={<div>Home View</div>} />
        </Routes>
      </MemoryRouter>
    );

    const backButton = screen.getByRole("button", { name: /back to application/i });
    expect(backButton).toBeInTheDocument();

    fireEvent.click(backButton);
    expect(screen.getByText("Home View")).toBeInTheDocument();
  });
});
