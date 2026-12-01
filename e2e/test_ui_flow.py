"""End-to-end UI test (Playwright, Python sync API).

Prereqs: full stack running (web :3000, api :4000, ai :8000) with seed data.
Run:     pip install pytest playwright && playwright install chromium
         pytest e2e -q
"""
import os
import re

import pytest
from playwright.sync_api import Page, expect, sync_playwright

WEB = os.getenv("WEB_URL", "http://localhost:3000")


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def login(browser, email: str) -> Page:
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.goto(f"{WEB}/login")
    page.fill("#email", email)
    page.fill("#password", "Password123!")
    page.click("button[type=submit]")
    page.wait_for_url("**/dashboard")
    return page


def test_login_validation(browser):
    page = browser.new_page()
    page.goto(f"{WEB}/login")
    page.click("button[type=submit]")
    expect(page.get_by_text("Enter a valid email")).to_be_visible()
    page.fill("#email", "owner@acme.test")
    page.fill("#password", "wrong-password")
    page.click("button[type=submit]")
    expect(page.get_by_text("Invalid email or password")).to_be_visible()


def test_dashboard_kpis(browser):
    page = login(browser, "owner@acme.test")
    for label in ["Agents", "Success rate", "Pending approvals", "Tokens used", "Estimated AI cost"]:
        expect(page.get_by_text(label, exact=True).first).to_be_visible()


def test_run_agent_and_approve(browser):
    page = login(browser, "operator@acme.test")
    page.goto(f"{WEB}/agents")
    page.get_by_text("Customer Support Assistant").first.click()
    page.fill('textarea[aria-label="Agent input"]', "Please email customer@example.com to confirm their refund was processed.")
    page.click('button:has-text("Run agent")')
    expect(page.get_by_text("Waiting for approval").first).to_be_visible(timeout=20000)
    page.goto(f"{WEB}/approvals")
    page.locator('button:has-text("Approve")').first.click()
    page.locator('div[role=dialog] button:has-text("Approve")').click()
    expect(page.get_by_text(re.compile("Approved — execution is now"))).to_be_visible(timeout=20000)


def test_auditor_is_read_only(browser):
    page = login(browser, "auditor@acme.test")
    expect(page.get_by_role("link", name="Audit log")).to_be_visible()
    page.goto(f"{WEB}/agents")
    expect(page.get_by_role("button", name="New agent")).to_have_count(0)


def test_tenant_isolation_in_ui(browser):
    page = login(browser, "owner@globex.test")
    page.goto(f"{WEB}/agents")
    expect(page.get_by_text("Globex Helper")).to_be_visible()
    expect(page.get_by_text("Customer Support Assistant")).to_have_count(0)
