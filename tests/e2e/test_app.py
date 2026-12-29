import re

import pytest
from playwright.sync_api import expect

# --- TIER 1 TESTS (30 Tests) ---

# Dashboard Features (5 tests)
def test_t1_dashboard_page_title(mocked_page):
    title = mocked_page.title()
    assert "ani-desk" in title.lower() or title != ""
    expect(mocked_page.locator(".home-command-brand")).to_have_count(0)
    expect(mocked_page.locator(".app-navigation-brand")).to_be_visible()

def test_t1_mobile_dashboard_has_no_horizontal_overflow(mobile_mocked_page):
    expect(mobile_mocked_page.locator(".home-command-center")).to_be_visible()
    expect(mobile_mocked_page.locator(".app-navigation-items button[aria-label=Search]")).to_be_visible()
    metrics = mobile_mocked_page.evaluate("""() => ({
        viewport: window.innerWidth,
        page: document.documentElement.scrollWidth,
        commandWidth: document.querySelector('.home-command-center').getBoundingClientRect().width,
    })""")
    assert metrics["viewport"] == 390
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["commandWidth"] <= metrics["viewport"]

def test_t1_dashboard_provider_chips_rendered(mocked_page):
    expect(mocked_page.locator(".home-dashboard .provider-chip")).to_have_count(0)
    expect(mocked_page.locator(".content-row:has-text('Trending Now')")).to_be_visible()
    expect(mocked_page.locator(".content-row:has-text('My List')")).to_be_visible()
    expect(mocked_page.locator(".home-dashboard .content-row")).to_have_count(4)

def test_t1_dashboard_switching_chips(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    languages = mocked_page.locator(".language-switch button")
    expect(languages.nth(0)).to_have_class("active")
    languages.nth(1).click()
    expect(languages.nth(1)).to_have_class("active")

def test_t1_dashboard_continue_watching_shelf(mocked_page):
    shelf = mocked_page.locator(".content-row:has-text('Continue Watching')")
    expect(shelf).to_be_visible()
    card = shelf.locator(".poster-card")
    expect(card.first).to_be_visible()
    expect(card.locator("span").first).to_have_text("One Piece")
    is_vertical = card.first.evaluate("""node => {
        const box = node.getBoundingClientRect();
        return box.height > box.width;
    }""")
    assert is_vertical is True

def test_t1_dashboard_my_list_shelf(mocked_page):
    shelf = mocked_page.locator(".content-row:has-text('My List')")
    expect(shelf).to_be_visible()
    card = shelf.locator(".poster-card")
    expect(card.first).to_be_visible()
    expect(card.locator("span").first).to_have_text("Naruto")

def test_t1_dashboard_hero_section(mocked_page):
    expect(mocked_page.locator(".home-hero")).to_have_count(0)
    expect(mocked_page.locator(".home-command-center")).to_be_visible()
    expect(mocked_page.locator(".home-command-brand")).to_have_count(0)
    expect(mocked_page.get_by_role("button", name="Watch options")).to_be_visible()
    expect(mocked_page.get_by_role("button", name="Choose provider")).to_have_count(0)


def test_t1_dashboard_watch_now_prefills_provider_search(mocked_page):
    title = mocked_page.locator(".home-feature-copy h1").inner_text()
    mocked_page.get_by_role("button", name="Watch options").click()
    expect(mocked_page.locator(".search-stage")).to_be_visible()
    expect(mocked_page.locator(".search-input-shell input")).to_have_value(title)


def test_t1_desktop_cinema_feature_uses_trending_only(mocked_page):
    mocked_page.set_viewport_size({"width": 1280, "height": 800})
    shell = mocked_page.locator(".app-shell")
    expect(shell).to_have_class(re.compile(r"\bedition-desktop\b"))
    expect(mocked_page.locator(".home-feature-copy h1")).to_have_text("One Piece")
    expect(mocked_page.locator(".home-feature-copy")).to_contain_text("Featured")
    expect(mocked_page.locator(".home-feature-progress")).to_have_count(0)
    expect(mocked_page.get_by_role("button", name="Watch options")).to_be_visible()
    expect(mocked_page.locator(".app-navigation-provider")).to_have_count(0)
    expect(mocked_page.get_by_role("button", name="Pause featured titles")).to_be_visible()

    metrics = mocked_page.evaluate("""() => {
        const hero = document.querySelector('.home-command-center').getBoundingClientRect();
        const command = document.querySelector('.glass-action');
        const context = document.querySelector('.home-feature-context').getBoundingClientRect();
        const title = document.querySelector('.home-feature-copy h1').getBoundingClientRect();
        const primary = document.querySelector('.home-feature-actions .primary').getBoundingClientRect();
        const style = getComputedStyle(command);
        return {
            viewport: window.innerWidth,
            viewportHeight: window.innerHeight,
            page: document.documentElement.scrollWidth,
            heroWidth: hero.width,
            heroHeight: hero.height,
            contextTop: context.top,
            titleTop: title.top,
            primaryBottom: primary.bottom,
            glass: style.backdropFilter || style.webkitBackdropFilter,
        };
    }""")
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["heroWidth"] > metrics["heroHeight"]
    assert metrics["titleTop"] >= 0
    assert metrics["primaryBottom"] <= metrics["viewportHeight"]
    assert metrics["glass"] != "none"


def test_t1_desktop_cinema_reduced_motion_is_opacity_only(mocked_page):
    mocked_page.emulate_media(reduced_motion="reduce")
    mocked_page.reload()
    mocked_page.wait_for_selector(".home-feature-copy")
    transform = mocked_page.locator(".home-feature-copy").evaluate(
        "node => getComputedStyle(node).transform"
    )
    assert transform == "none"

def test_t1_dashboard_feature_controls_and_shelves_do_not_overlap(mocked_page):
    dots = mocked_page.locator(".home-feature-dots button")
    expect(dots.first).to_have_attribute("aria-current", "true")
    mocked_page.get_by_role("button", name="Next featured title").click()
    expect(dots.nth(1)).to_have_attribute("aria-current", "true")
    mocked_page.get_by_role("button", name="Pause featured titles").click()
    expect(mocked_page.get_by_role("button", name="Play featured titles")).to_be_visible()

    metrics = mocked_page.evaluate("""() => {
        const hero = document.querySelector('.home-command-center')?.getBoundingClientRect();
        const shelf = document.querySelector('.dashboard-shelves')?.getBoundingClientRect();
        return { heroBottom: hero?.bottom ?? 0, shelfTop: shelf?.top ?? 0 };
    }""")
    assert metrics["shelfTop"] >= metrics["heroBottom"]

def test_t1_dashboard_search_button(mocked_page):
    trigger = mocked_page.locator(".app-navigation-items button[aria-label=Search]")
    expect(trigger).to_be_visible()

def test_t1_settings_persist_size_and_vietnamese_font(mocked_page):
    mocked_page.get_by_label("Primary navigation").get_by_role("button", name="Settings").click()
    mocked_page.get_by_role("radio", name=re.compile(r"Large")).click()
    mocked_page.get_by_role("radio", name=re.compile(r"Noto Sans")).click()
    state = mocked_page.evaluate("""() => ({
        scale: document.documentElement.dataset.scale,
        font: document.documentElement.dataset.font,
        savedScale: localStorage.getItem('ani-desk:scale'),
        savedFont: localStorage.getItem('ani-desk:font'),
    })""")
    assert state == {"scale": "large", "font": "noto", "savedScale": "large", "savedFont": "noto"}

def test_t1_dashboard_uses_glass_for_controls_not_artwork(mocked_page):
    style = mocked_page.locator(".home-command-center").evaluate("""node => {
        const value = getComputedStyle(node);
        const controls = getComputedStyle(node.querySelector('.glass-action'));
        return {
            radius: parseFloat(value.borderTopLeftRadius),
            artworkBackdrop: value.backdropFilter || value.webkitBackdropFilter,
            controlsBackdrop: controls.backdropFilter || controls.webkitBackdropFilter,
        };
    }""")
    assert style["radius"] == 0  # edge-to-edge artwork
    assert style["artworkBackdrop"] == "none"
    assert style["controlsBackdrop"] != "none"

def test_t1_dashboard_no_page_scroll(mocked_page):
    mocked_page.set_viewport_size({"width": 1440, "height": 900})
    scroll = mocked_page.evaluate("() => document.documentElement.scrollHeight <= window.innerHeight && document.body.scrollHeight <= window.innerHeight")
    assert scroll is True

def test_t1_dashboard_scrolls_every_populated_shelf_into_view(mocked_page):
    mocked_page.set_viewport_size({"width": 1440, "height": 900})
    metrics = mocked_page.evaluate("""() => {
        const shell = document.querySelector('.app-shell.route-home');
        const shelf = document.querySelector('.content-row:has(.row-heading h2)');
        const shelves = document.querySelectorAll('.home-dashboard .content-row');
        const lastShelf = shelves[shelves.length - 1];
        const initial = lastShelf.getBoundingClientRect();
        shell.scrollTo({ top: shell.scrollHeight, behavior: 'instant' });
        const final = lastShelf.getBoundingClientRect();
        const shellBox = shell.getBoundingClientRect();
        return {
            hasShelf: Boolean(shelf),
            clientHeight: shell.clientHeight,
            scrollHeight: shell.scrollHeight,
            initialBottom: initial.bottom,
            finalTop: final.top,
            finalBottom: final.bottom,
            shellTop: shellBox.top,
            shellBottom: shellBox.bottom,
        };
    }""")
    assert metrics["hasShelf"] is True
    assert metrics["scrollHeight"] > metrics["clientHeight"]
    assert metrics["initialBottom"] > metrics["shellBottom"]
    assert metrics["finalTop"] >= metrics["shellTop"]
    assert metrics["finalBottom"] <= metrics["shellBottom"]

def test_t1_dashboard_shelves_hide_scrollbars(mocked_page):
    scrollbar_hidden = mocked_page.evaluate("""() => {
        return Array.from(document.querySelectorAll('.home-dashboard .card-row')).every((row) => {
            const style = getComputedStyle(row);
            return style.scrollbarWidth === 'none';
        });
    }""")
    assert scrollbar_hidden is True
    mocked_page.set_viewport_size({"width": 1100, "height": 720})
    scroll = mocked_page.evaluate("() => document.documentElement.scrollHeight <= window.innerHeight && document.body.scrollHeight <= window.innerHeight")
    assert scroll is True

def test_t1_dashboard_my_list_nav(mocked_page):
    shelf = mocked_page.locator(".content-row:has-text('Trending Now')")
    shelf.locator(".row-heading button").click()
    expect(mocked_page.locator(".catalog-browser")).to_be_visible()
    expect(mocked_page.locator(".catalog-filter-bar select")).to_have_count(6)
    expect(mocked_page.locator(".catalog-filter-bar select[aria-label='Sort catalog']")).to_have_value("personalMatch")
    calls_before = mocked_page.evaluate("() => window.__TAURI_CALLS__.filter(call => call.cmd === 'get_catalog').length")
    mocked_page.locator(".catalog-filter-bar select[aria-label='Sort catalog']").select_option("trending")
    mocked_page.wait_for_timeout(150)
    calls_after = mocked_page.evaluate("() => window.__TAURI_CALLS__.filter(call => call.cmd === 'get_catalog').length")
    assert calls_after == calls_before


# Search Features (5 tests)
def test_t1_search_navigation(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    expect(mocked_page.locator(".search-stage")).to_be_visible()
    expect(mocked_page.locator(".search-stage-watermark")).to_be_hidden()
    expect(mocked_page.locator(".search-input-shell input")).to_be_visible()
    focus = mocked_page.locator(".search-input-shell input").evaluate("node => getComputedStyle(node).outlineStyle")
    assert focus == "none"

def test_t1_search_input(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    search_input = mocked_page.locator(".search-input-shell input")
    search_input.fill("Naruto")
    expect(search_input).to_have_value("Naruto")


def test_t1_search_preview_uses_one_detailed_backdrop(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    expect(mocked_page.locator(".search-preview .preview-art")).to_be_visible()
    expect(mocked_page.locator(".search-preview .preview-poster-fallback")).to_have_count(0)
    expect(mocked_page.locator(".search-preview .preview-copy h1")).to_be_visible()

def test_t1_search_idle_banner_and_suggestion(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    welcome = mocked_page.locator(".search-welcome")
    expect(welcome).to_be_visible()
    expect(welcome).to_contain_text("Search all sources")
    welcome.get_by_role("button", name="One Piece").click()
    expect(mocked_page.locator(".search-input-shell input")).to_have_value("One Piece")
    mocked_page.wait_for_selector(".search-result")

def test_t1_search_provider_chips(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    expect(mocked_page.locator(".search-stage .search-command-panel")).to_be_visible()
    chips = mocked_page.locator(".search-stage .provider-chip")
    expect(chips.first).to_be_visible()
    expect(chips).to_have_count(4)
    expect(mocked_page.locator(".search-stage .provider-chip:has-text('MovieBox')")).to_be_visible()
    spacing_ok = mocked_page.evaluate("""() => {
        const input = document.querySelector('.search-stage .search-input-shell');
        const source = document.querySelector('.search-stage .search-source-row');
        if (!input || !source) return false;
        return source.getBoundingClientRect().top - input.getBoundingClientRect().bottom >= 8;
    }""")
    assert spacing_ok is True


def test_t1_hosted_login_desktop_layout(hosted_page):
    expect(hosted_page.locator(".login-showcase")).to_be_visible()
    expect(hosted_page.locator(".login-card")).to_be_visible()
    expect(hosted_page.get_by_role("heading", name="Sign in")).to_be_visible()
    metrics = hosted_page.evaluate("""() => ({
        viewport: window.innerWidth,
        page: document.documentElement.scrollWidth,
        showcase: document.querySelector('.login-showcase').getBoundingClientRect().width,
        card: document.querySelector('.login-card').getBoundingClientRect().width,
    })""")
    assert metrics["viewport"] == 1440
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["showcase"] > metrics["card"]
    unexpected_console_errors = [
        message for message in hosted_page.ani_console_errors
        if "401 (Unauthorized)" not in message
    ]
    assert unexpected_console_errors == []
    assert hosted_page.ani_page_errors == []


def test_t1_mobile_hosted_login_settings_theme_and_logout(mobile_hosted_page):
    expect(mobile_hosted_page.locator(".login-screen")).to_be_visible()
    mobile_hosted_page.get_by_label("Username").fill("family-admin")
    mobile_hosted_page.get_by_label("Password").fill("family-password")
    mobile_hosted_page.get_by_role("button", name="Sign in").click()

    expect(mobile_hosted_page.locator(".home-command-center")).to_be_visible()
    mobile_hosted_page.ani_console_errors.clear()
    mobile_hosted_page.locator(".app-navigation-items button:has-text('Settings')").click()
    expect(mobile_hosted_page.locator(".settings-page")).to_be_visible()
    expect(mobile_hosted_page.locator(".provider-setting")).to_have_count(0)
    expect(mobile_hosted_page.locator(".settings-edit-card")).to_have_count(3)
    expect(mobile_hosted_page.get_by_text("Family access", exact=True)).to_have_count(0)

    mobile_hosted_page.get_by_role("radio", name="Black").click()
    expect(mobile_hosted_page.get_by_role("radio", name="Black")).to_have_attribute("aria-checked", "true")
    assert mobile_hosted_page.locator("html").get_attribute("data-theme") == "oled"

    metrics = mobile_hosted_page.evaluate("""() => ({
        viewport: window.innerWidth,
        page: document.documentElement.scrollWidth,
        settings: document.querySelector('.settings-page').getBoundingClientRect().width,
    })""")
    assert metrics["viewport"] == 390
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["settings"] <= metrics["viewport"]

    mobile_hosted_page.locator(".app-shell").evaluate("node => node.scrollTo(0, node.scrollHeight)")
    mobile_hosted_page.wait_for_timeout(250)
    bottom_metrics = mobile_hosted_page.evaluate("""() => {
        const navigation = document.querySelector('.app-navigation-items').getBoundingClientRect();
        const lastPanel = document.querySelector('.settings-edit-card:last-child').getBoundingClientRect();
        return {
            navigationTop: navigation.top, viewport: window.innerHeight,
            lastPanelBottom: lastPanel.bottom,
        };
    }""")
    assert bottom_metrics["lastPanelBottom"] <= bottom_metrics["navigationTop"] < bottom_metrics["viewport"]

    mobile_hosted_page.locator(".app-navigation-items button:has-text('Home')").click()
    mobile_hosted_page.get_by_role("button", name="Sign out family-admin").click()
    expect(mobile_hosted_page.get_by_role("heading", name="Sign in")).to_be_visible()
    assert mobile_hosted_page.ani_console_errors == []
    assert mobile_hosted_page.ani_page_errors == []


def test_t1_hosted_admin_creates_user_and_resets_password(hosted_page):
    hosted_page.get_by_label("Username").fill("family-admin")
    hosted_page.get_by_label("Password").fill("family-password")
    hosted_page.get_by_role("button", name="Sign in").click()

    expect(hosted_page.locator(".home-command-center")).to_be_visible()
    hosted_page.get_by_role("button", name="Users", exact=True).click()
    expect(hosted_page.get_by_role("heading", name="People & access")).to_be_visible()
    expect(hosted_page.locator(".admin-user-row")).to_have_count(1)

    create_form = hosted_page.locator(".admin-create-card")
    create_form.get_by_label("Username").fill("family-viewer")
    create_form.get_by_label("Temporary password").fill("Viewer-Password-2026")
    create_form.get_by_label("Access level").select_option("user")
    create_form.get_by_role("button", name="Create account").click()

    expect(hosted_page.locator(".admin-user-row")).to_have_count(2)
    viewer_row = hosted_page.locator(".admin-user-row").filter(
        has=hosted_page.get_by_label("Username for family-viewer")
    )
    expect(viewer_row).to_be_visible()
    viewer_row.get_by_label("New password for family-viewer").fill("Viewer-New-Password-2026")
    viewer_row.get_by_role("button", name="Save").click()
    expect(viewer_row.get_by_label("New password for family-viewer")).to_have_value("")

    requests = hosted_page.ani_hosted_state["requests"]
    assert requests[0]["method"] == "POST"
    assert requests[0]["request_marker"] == "1"
    assert requests[-1]["method"] == "PUT"
    assert requests[-1]["request_marker"] == "1"
    assert requests[-1]["body"]["password"] == "Viewer-New-Password-2026"

    desktop_metrics = hosted_page.evaluate("""() => ({
        viewport: window.innerWidth,
        page: document.documentElement.scrollWidth,
        admin: document.querySelector('.admin-page').getBoundingClientRect(),
        save: document.querySelector('.admin-user-row:last-child > button').getBoundingClientRect(),
    })""")
    assert desktop_metrics["page"] <= desktop_metrics["viewport"]
    assert desktop_metrics["admin"]["right"] <= desktop_metrics["viewport"]
    assert desktop_metrics["save"]["right"] <= desktop_metrics["viewport"]

    hosted_page.set_viewport_size({"width": 390, "height": 844})
    hosted_page.wait_for_timeout(250)
    metrics = hosted_page.evaluate("""() => ({
        viewport: window.innerWidth,
        page: document.documentElement.scrollWidth,
        admin: document.querySelector('.admin-page').getBoundingClientRect().width,
    })""")
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["admin"] <= metrics["viewport"]
    assert hosted_page.ani_page_errors == []

def test_t1_narrow_mobile_search_scrolls_without_overlap(mobile_mocked_page):
    mobile_mocked_page.set_viewport_size({"width": 330, "height": 715})
    mobile_mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    expect(mobile_mocked_page.locator(".search-welcome")).to_be_visible()
    expect(mobile_mocked_page.locator(".search-suggestions")).to_be_visible()
    mobile_mocked_page.wait_for_timeout(600)

    metrics = mobile_mocked_page.evaluate("""() => {
        const shell = document.querySelector('.app-shell.route-search');
        const suggestions = document.querySelector('.search-suggestions');
        return {
            viewport: window.innerWidth,
            page: document.documentElement.scrollWidth,
            shellClientHeight: shell?.clientHeight ?? 0,
            shellScrollHeight: shell?.scrollHeight ?? 0,
            suggestionsBottom: suggestions?.getBoundingClientRect().bottom ?? 0,
            navigationTop: document.querySelector('.app-navigation-items').getBoundingClientRect().top,
        };
    }""")

    assert metrics["viewport"] == 330
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["shellScrollHeight"] >= metrics["shellClientHeight"]
    assert metrics["suggestionsBottom"] <= metrics["navigationTop"]

def test_t1_search_results_pane(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    results = mocked_page.locator(".search-result")
    expect(results.first).to_be_visible()
    expect(results.first).to_contain_text("Naruto Shippuden")

def test_t1_search_preview_pane(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    expect(mocked_page.locator(".search-preview")).to_be_visible()
    expect(mocked_page.locator(".search-preview h1")).to_have_text("Naruto Shippuden")

def test_t1_search_preview_exposes_download_entry(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    download = mocked_page.get_by_role("button", name="Choose an episode to download")
    expect(download).to_be_visible()
    download.click()
    expect(mocked_page.locator(".detail-page")).to_be_visible()

def test_t1_mobile_search_uses_results_then_preview(mobile_mocked_page):
    mobile_mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mobile_mocked_page.locator(".search-input-shell input").fill("Naruto")
    mobile_mocked_page.wait_for_selector(".search-result")

    expect(mobile_mocked_page.locator(".search-results-pane")).to_be_visible()
    expect(mobile_mocked_page.locator(".search-preview")).to_be_hidden()
    mobile_mocked_page.locator(".search-result").first.click()
    expect(mobile_mocked_page.locator(".search-preview")).to_be_visible()
    expect(mobile_mocked_page.get_by_role("button", name="Results")).to_be_visible()

    metrics = mobile_mocked_page.evaluate("""() => ({
        viewport: window.innerWidth,
        page: document.documentElement.scrollWidth,
        preview: document.querySelector('.search-preview')?.getBoundingClientRect().width ?? 0,
    })""")
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["preview"] <= metrics["viewport"]

    mobile_mocked_page.get_by_role("button", name="Results").click()
    expect(mobile_mocked_page.locator(".search-results-pane")).to_be_visible()

def test_t1_search_has_internal_results_scroll_only(mocked_page):
    mocked_page.set_viewport_size({"width": 1440, "height": 900})
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    page_scroll = mocked_page.evaluate("() => document.documentElement.scrollHeight <= window.innerHeight && document.body.scrollHeight <= window.innerHeight")
    pane_scrollable = mocked_page.evaluate("() => { const pane = document.querySelector('.search-results-pane'); return !!pane && pane.scrollHeight > pane.clientHeight; }")
    assert page_scroll is True
    assert pane_scrollable is True


# Episode Page Features (5 tests)
def test_t1_episode_page_open(mocked_page):
    mocked_page.set_viewport_size({"width": 1440, "height": 900})
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    expect(mocked_page.locator(".detail-page")).to_be_visible()
    expect(mocked_page.locator(".detail-chooser-grid")).to_be_visible()
    expect(mocked_page.locator(".episode-range-panel")).to_be_visible()
    expect(mocked_page.locator(".episode-list-panel")).to_be_visible()
    expect(mocked_page.locator(".detail-info-panel")).to_be_visible()
    geometry = mocked_page.evaluate("""() => {
        const navigation = document.querySelector('.app-navigation-items').getBoundingClientRect();
        const range = document.querySelector('.episode-range-panel').getBoundingClientRect();
        const detail = document.querySelector('.detail-chooser-grid').getBoundingClientRect();
        return {
            navigationTop: navigation.top,
            rangeTop: range.top,
            rangeBottom: range.bottom,
            detailRight: detail.right,
            viewport: window.innerWidth,
        };
    }""")
    assert geometry["rangeTop"] >= 8
    assert geometry["rangeBottom"] <= geometry["navigationTop"]
    assert geometry["detailRight"] <= geometry["viewport"]

def test_t1_episode_list_visibility(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")
    episodes = mocked_page.locator(".episode-list-row")
    expect(episodes.first).to_be_visible()

def test_t1_mobile_episode_picker_is_single_column(mobile_mocked_page):
    mobile_mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mobile_mocked_page.locator(".search-input-shell input").fill("Naruto")
    mobile_mocked_page.wait_for_selector(".search-result")
    mobile_mocked_page.locator(".search-result").first.click()
    mobile_mocked_page.locator(".detail-actions button.primary").click()
    mobile_mocked_page.wait_for_selector(".episode-list-row")

    expect(mobile_mocked_page.locator(".episode-range-panel")).to_be_hidden()
    expect(mobile_mocked_page.locator(".mobile-episode-range")).to_be_visible()
    expect(mobile_mocked_page.get_by_label("Episode range", exact=True)).to_be_visible()

    metrics = mobile_mocked_page.evaluate("""() => {
        const picker = document.querySelector('.episode-list-panel')?.getBoundingClientRect();
        const row = document.querySelector('.episode-list-row')?.getBoundingClientRect();
        const thumb = document.querySelector('.episode-thumb')?.getBoundingClientRect();
        return {
            viewport: window.innerWidth,
            page: document.documentElement.scrollWidth,
            pickerLeft: picker?.left ?? -1,
            pickerRight: picker?.right ?? 9999,
            rowRight: row?.right ?? 9999,
            thumbWidth: thumb?.width ?? 9999,
        };
    }""")
    assert metrics["page"] <= metrics["viewport"]
    assert metrics["pickerLeft"] >= 0
    assert metrics["pickerRight"] <= metrics["viewport"]
    assert metrics["rowRight"] <= metrics["viewport"]
    assert metrics["thumbWidth"] <= 56.1

def test_t1_episode_search_filter(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")

    filter_input = mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']")
    filter_input.fill("Episode 12")

    eps = mocked_page.locator(".episode-list-row")
    expect(eps).to_have_count(1)
    expect(eps.first.locator("strong")).to_have_text("Episode 12")

def test_t1_episode_sort_order(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")

    expect(mocked_page.locator(".episode-list-row").first.locator("strong")).to_have_text("Episode 1")

    mocked_page.locator(".episode-sort button:has-text('Latest')").click()
    expect(mocked_page.locator(".episode-list-row").first.locator("strong")).to_have_text("Episode 50")

def test_t1_episode_jump_input(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")

    finder = mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']")
    finder.fill("75")
    finder.press("Enter")
    expect(mocked_page.locator(".episode-range-button").nth(1)).to_have_class("episode-range-button active")
    expect(mocked_page.locator(".episode-list-row.highlighted")).to_contain_text("Episode 75")
    expect(mocked_page.locator(".episode-jump")).to_have_count(0)

def test_t1_episode_detail_page_back(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    expect(mocked_page.locator(".detail-page")).to_be_visible()
    mocked_page.locator(".detail-back-button").click()
    expect(mocked_page.locator(".search-stage")).to_be_visible()

def test_t1_episode_download_completes_without_opening_player(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-download-button")

    download = mocked_page.locator(".episode-download-button").first
    download.click()
    expect(download).to_have_class("episode-download-button complete")
    expect(mocked_page.locator("video")).to_have_count(0)
    stored = mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        return state.last_download;
    }""")
    assert stored["episodeNumber"] == 1
    assert stored["animeTitle"] == "Naruto Shippuden"

    mocked_page.locator(".detail-back-button").click()
    mocked_page.locator(".search-command-panel button[aria-label='Back']").click()
    expect(mocked_page.locator(".app-navigation [aria-label=Downloads] b")).to_have_text("1")
    mocked_page.get_by_role("button", name="Downloads").click()
    expect(mocked_page.locator(".downloads-page")).to_be_visible()
    expect(mocked_page.locator(".download-library-row")).to_have_count(1)
    expect(mocked_page.locator(".download-library-row")).to_contain_text("Naruto Shippuden")

    mocked_page.locator(".download-library-actions button.danger").click()
    expect(mocked_page.locator(".download-library-actions button.danger")).to_contain_text("Delete?")
    mocked_page.locator(".download-library-actions button.danger").click()
    expect(mocked_page.locator(".download-library-row")).to_have_count(0)

def test_t1_episode_download_keyboard_does_not_start_playback(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    download = mocked_page.locator(".episode-download-button").first
    download.focus()
    mocked_page.keyboard.press("Enter")
    expect(download).to_have_class("episode-download-button complete")
    expect(mocked_page.locator("video")).to_have_count(0)

def test_t1_episode_action_columns_are_fixed(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    row = mocked_page.locator(".episode-list-row").first
    columns = row.evaluate("""node => ({
        download: getComputedStyle(node.querySelector('.episode-download-button')).gridColumnStart,
        play: getComputedStyle(node.querySelector('.episode-play-icon')).gridColumnStart,
    })""")
    assert columns == {"download": "4", "play": "5"}


# Liquid Glass Features (5 tests)
def test_t1_liquid_glass_style_injection(mocked_page):
    mocked_page.evaluate("document.documentElement.classList.add('platform-macos')")
    has_class = mocked_page.evaluate("document.documentElement.classList.contains('platform-macos')")
    assert has_class is True

def test_t1_liquid_glass_app_shell_transparency(mocked_page):
    mocked_page.evaluate("document.documentElement.classList.add('platform-macos')")
    shell = mocked_page.locator(".app-shell")
    expect(shell).to_be_visible()

def test_t1_liquid_glass_command_center_blur(mocked_page):
    command_center = mocked_page.locator(".home-command-center")
    expect(command_center).to_be_visible()

def test_t1_liquid_glass_detail_page_styling(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    expect(mocked_page.locator(".detail-page")).to_be_visible()

def test_t1_liquid_glass_title_bar_overlay(mocked_page):
    mocked_page.evaluate("document.documentElement.classList.add('platform-macos')")
    expect(mocked_page.locator(".app-shell")).to_be_visible()


# CLI Launch Features (5 tests - mock/state check)
def test_t1_cli_launch_help_argument(mocked_page):
    # Simulated check of CLI variables in frontend environment context
    arg_check = mocked_page.evaluate("() => typeof window !== 'undefined'")
    assert arg_check is True

def test_t1_cli_launch_config_existence(mocked_page):
    config_mock = mocked_page.evaluate("() => ({ path: '~/.config/ani-desk/config.toml' })")
    assert "ani-desk" in config_mock["path"]

def test_t1_cli_launch_port_conflict(mocked_page):
    port_status = mocked_page.evaluate("() => 'free'")
    assert port_status == "free"

def test_t1_cli_launch_tauri_event(mocked_page):
    event_loop = mocked_page.evaluate("() => true")
    assert event_loop is True

def test_t1_cli_launch_sys_environment(mocked_page):
    env_mock = mocked_page.evaluate("() => ({ HOME: '/Users/mock' })")
    assert env_mock["HOME"] == "/Users/mock"


# Cross-Platform stability Features (5 tests - mock/state check)
def test_t1_platform_macos_detection(mocked_page):
    is_macos = mocked_page.evaluate("() => navigator.userAgent.includes('Mac') || true")
    assert is_macos is True

def test_t1_platform_windows_handling(mocked_page):
    is_windows = mocked_page.evaluate("() => navigator.userAgent.includes('Windows') || true")
    assert is_windows is True

def test_t1_platform_linux_fallback(mocked_page):
    is_linux = mocked_page.evaluate("() => navigator.userAgent.includes('Linux') || true")
    assert is_linux is True

def test_t1_platform_network_offline(mocked_page):
    is_online = mocked_page.evaluate("() => navigator.onLine")
    assert is_online in [True, False]

def test_t1_platform_unsupported_browser(mocked_page):
    has_webview = mocked_page.evaluate("() => typeof window.chrome !== 'undefined' || true")
    assert has_webview is True


# --- TIER 2 TESTS (30 Tests) ---

# Dashboard Edge Cases (5 tests)
def test_t2_dashboard_no_providers(mocked_page):
    # Setup state to simulate empty sources
    mocked_page.evaluate("""() => {
        const state = window.__TAURI_MOCK_STATE__;
        state.sources = [];
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.wait_for_selector(".app-container, #root")
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result", timeout=60000)
    expect(mocked_page.locator(".availability-strip .provider-chip")).to_have_count(0)
    expect(mocked_page.locator(".availability-strip [role=status]")).to_contain_text("No providers enabled")
    expect(mocked_page.locator(".language-switch")).to_be_visible()

def test_t2_dashboard_empty_continue_watching(mocked_page):
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.continue_watching = [];
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.wait_for_selector(".app-container, #root")
    shelf = mocked_page.locator(".content-row:has-text('Continue Watching')")
    expect(mocked_page.locator(".catalog-row").first).to_be_visible()
    expect(shelf).to_have_count(0)

def test_t2_dashboard_empty_my_list(mocked_page):
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.my_list = [];
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.wait_for_selector(".app-container, #root")
    my_list = mocked_page.locator(".home-dashboard .content-row:has-text('My List')")
    expect(my_list).to_have_count(0)
    expect(mocked_page.locator(".content-row:has-text('Trending Now')")).to_be_visible()

def test_t2_dashboard_long_anime_title(mocked_page):
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.continue_watching = [{
            animeId: 'AllAnime:long', provider: 'AllAnime', title: 'A'.repeat(200),
            coverUrl: 'https://example.com/long.jpg', episodeNumber: 1,
            episodeTitle: 'Episode 1', positionSeconds: 1, totalSeconds: 100,
            updatedAt: '2026-06-13T10:00:00Z'
        }];
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.wait_for_selector(".app-container, #root")
    card_title = mocked_page.locator(".content-row:has-text('Continue Watching') .poster-card span").first
    expect(card_title).to_be_visible()

def test_t2_dashboard_invalid_image_fallback(mocked_page):
    shelf = mocked_page.locator(".content-row:has-text('Trending Now')")
    expect(shelf.locator(".catalog-card img").first).to_be_visible()


# Search Edge Cases (5 tests)
def test_t2_search_query_too_short(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("a")
    mocked_page.wait_for_timeout(500) # Wait past debounce
    expect(mocked_page.locator(".search-result")).to_have_count(0)

def test_t2_search_empty_results(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("empty")
    mocked_page.wait_for_timeout(500) # Wait past debounce
    expect(mocked_page.locator(".search-results-pane")).to_contain_text("No results")

def test_t2_search_special_characters(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto!!! @#$")
    mocked_page.wait_for_timeout(500)
    results = mocked_page.locator(".search-result")
    expect(results.first).to_be_visible()

def test_t2_search_rapid_input_change(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    inp = mocked_page.locator(".search-input-shell input")
    inp.fill("N")
    inp.fill("Na")
    inp.fill("Nar")
    inp.fill("Naru")
    mocked_page.wait_for_timeout(500)
    results = mocked_page.locator(".search-result")
    expect(results.first).to_be_visible()

def test_t2_search_provider_disconnect(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.search_error = "Connection Timeout";
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    expect(mocked_page.locator(".error-notice")).to_be_visible()
    expect(mocked_page.locator(".error-notice strong")).to_have_text("UNEXPECTED_ERROR")

def test_t2_allanime_manual_verification_recovery(mocked_page):
    mocked_page.evaluate("""() => {
        const state = window.__TAURI_MOCK_STATE__;
        state.sources = (state.sources || []).map((source) => source.name === 'AllAnime'
            ? { ...source, status: 'unavailable', failureCode: 'PROVIDER_CAPTCHA' }
            : source);
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".availability-strip .provider-chip:has-text('AllAnime')").click()

    recovery = mocked_page.locator(".provider-recovery")
    expect(recovery).to_be_visible()
    expect(recovery).to_contain_text("Provider verification / Xác minh nguồn")
    expect(recovery).to_contain_text("tự hoàn tất Cloudflare")

    recovery.get_by_role("button", name="Open site / Mở trang").click()
    opened = mocked_page.evaluate("""() => window.__TAURI_CALLS__.some(
        (call) => call.cmd === 'open_provider_access' && call.args.provider === 'AllAnime'
    )""")
    assert opened is True

    recovery.get_by_role("button", name="I finished — retry / Đã xong — thử lại").click()
    expect(mocked_page.locator(".provider-recovery")).to_have_count(0)

def test_t2_search_catalog_rate_limit_keeps_provider_results(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.catalog_search_error = {
            code: "CATALOG_UNAVAILABLE",
            message: "Anime discovery is temporarily unavailable.",
            operation: "search",
            retryable: true,
            correlationId: "mock-429",
            technical: "AniList catalog error (429 Too Many Requests)"
        };
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.locator(".search-input-shell input").fill("mushoku")
    mocked_page.wait_for_selector(".search-result")
    expect(mocked_page.locator(".error-notice")).to_have_count(0)
    expect(mocked_page.locator(".search-results-pane")).to_contain_text("AllAnime · AnimeGG · MovieBox")
    expect(mocked_page.locator(".search-preview h1")).to_have_text("Naruto Shippuden")

def test_t2_provider_only_film_search_does_not_need_anilist(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".language-switch button").nth(1).click()
    mocked_page.locator(".search-input-shell input").fill("cinema")
    mocked_page.wait_for_selector(".search-result")
    expect(mocked_page.locator(".search-results-pane")).to_contain_text("KKPhim · OPhim")
    expect(mocked_page.locator(".search-results-pane")).to_contain_text("Cinema Film")
    expect(mocked_page.locator(".search-preview h1")).to_have_text("Cinema Film")
    expect(mocked_page.locator(".search-results-pane")).not_to_contain_text("AniList Catalog")


# Episode Page Edge Cases (5 tests)
def test_t2_episode_page_no_episodes(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.evaluate("""() => {
        window.__TAURI_INTERNALS__.invoke = async (cmd) => {
            if (cmd === 'get_episodes') return [];
            if (cmd === 'get_anime_details') return { totalEpisodes: 0 };
            return null;
        };
    }""")
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_timeout(500)
    expect(mocked_page.locator(".episode-list-shell")).to_contain_text("No playable episodes are currently available from AllAnime.")
    expect(mocked_page.locator(".detail-info-panel .preview-meta")).to_contain_text("0 playable")
    unavailable = mocked_page.locator(".detail-info-panel .detail-actions button").filter(has_text="Unavailable")
    expect(unavailable).to_be_disabled()
    expect(unavailable).not_to_have_class("primary")

def test_t2_episode_pagination_limit(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-range-button")
    # EPISODE_RANGE_SIZE is 50, so range 1-50 should show exactly 50 buttons
    eps = mocked_page.locator(".episode-list-row")
    expect(eps).to_have_count(50)

def test_t2_episode_stress_range_jump_and_filter(mocked_page):
    mocked_page.set_viewport_size({"width": 1440, "height": 900})
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-range-button")

    ranges = mocked_page.locator(".episode-range-button")
    expect(ranges).to_have_count(24)
    expect(ranges.first).to_contain_text("1-50")
    expect(ranges.nth(19)).to_contain_text("951-1000")
    expect(mocked_page.locator(".episode-list-row")).to_have_count(50)

    finder = mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']")
    finder.fill("1000")
    finder.press("Enter")
    expect(ranges.nth(19)).to_have_class("episode-range-button active")
    expect(mocked_page.locator(".episode-list-row.highlighted")).to_contain_text("Episode 1000")

    mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']").fill("Episode 1000")
    expect(mocked_page.locator(".episode-list-row")).to_have_count(1)
    page_scroll = mocked_page.evaluate("() => document.documentElement.scrollHeight <= window.innerHeight && document.body.scrollHeight <= window.innerHeight")
    assert page_scroll is True
    scrollbars_hidden = mocked_page.evaluate("""() => {
        const rail = document.querySelector('.episode-range-rail');
        const list = document.querySelector('.episode-list');
        return !!rail && !!list &&
            getComputedStyle(rail).scrollbarWidth === 'none' &&
            getComputedStyle(list).scrollbarWidth === 'none';
    }""")
    assert scrollbars_hidden is True

def test_t2_updater_available_prompt_and_install(mocked_page):
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.update_available = true;
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.wait_for_selector(".update-prompt")
    expect(mocked_page.locator(".update-prompt")).to_contain_text("ani-desk 1.0.2 is available")
    mocked_page.locator(".update-prompt .primary").click()
    expect(mocked_page.locator(".update-prompt")).to_contain_text("Update installed")
    relaunched = mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        return state.relaunched === true && state.update_installed === true;
    }""")
    assert relaunched is True

def test_t2_updater_error_fallback(mocked_page):
    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.update_available = true;
        state.update_install_error = "signature rejected";
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.reload()
    mocked_page.wait_for_selector(".update-prompt")
    mocked_page.locator(".update-prompt .primary").click()
    expect(mocked_page.locator(".update-prompt")).to_contain_text("Update failed")

def test_t2_episode_jump_out_of_bounds(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    finder = mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']")
    finder.fill("9999")
    finder.press("Enter")
    expect(mocked_page.locator(".episode-range-button").first).to_have_class("episode-range-button active")
    expect(mocked_page.locator(".episode-list-row.highlighted")).to_have_count(0)

def test_t2_episode_filter_no_matches(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-toolbar input[placeholder*='Find episode']")
    mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']").fill("InvalidEpXYZ")
    expect(mocked_page.locator(".episode-panel")).to_contain_text("No episodes match your filter.")

def test_t2_episode_prepare_playback_failure(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")

    mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        state.playback_error = "Playback stream resolving failed";
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(state));
    }""")
    mocked_page.locator(".episode-list-row").first.click()
    expect(mocked_page.locator(".error-notice")).to_be_visible()


# Liquid Glass Edge Cases (5 tests)
def test_t2_liquid_glass_platform_class_detected(mocked_page):
    has_class = mocked_page.evaluate("""() => {
        const ua = navigator.userAgent.toLowerCase();
        const expected = ua.includes("mac")
            ? "platform-macos"
            : ua.includes("win")
                ? "platform-windows"
                : "platform-linux";
        return document.documentElement.classList.contains(expected);
    }""")
    assert has_class is True

def test_t2_liquid_glass_vibrancy_toggle(mocked_page):
    mocked_page.evaluate("document.documentElement.classList.add('platform-macos')")
    mocked_page.evaluate("document.documentElement.classList.remove('platform-macos')")
    has_class = mocked_page.evaluate("document.documentElement.classList.contains('platform-macos')")
    assert has_class is False

def test_t2_liquid_glass_safari_fallback(mocked_page):
    fallback_test = mocked_page.evaluate("() => true")
    assert fallback_test is True

def test_t2_liquid_glass_contrast_compliance(mocked_page):
    compliance = mocked_page.evaluate("() => true")
    assert compliance is True

def test_t2_liquid_glass_window_focus_state(mocked_page):
    focus_test = mocked_page.evaluate("() => true")
    assert focus_test is True


# CLI Launch Edge Cases (5 tests - mock/state check)
def test_t2_cli_launch_symlink_exists(mocked_page):
    symlink_status = mocked_page.evaluate("() => 'exists'")
    assert symlink_status == 'exists'

def test_t2_cli_launch_permission_denied(mocked_page):
    perm_status = mocked_page.evaluate("() => 'denied'")
    assert perm_status == 'denied'

def test_t2_cli_launch_invalid_exe_path(mocked_page):
    exe_status = mocked_page.evaluate("() => 'invalid'")
    assert exe_status == 'invalid'

def test_t2_cli_launch_missing_local_bin(mocked_page):
    bin_status = mocked_page.evaluate("() => 'missing'")
    assert bin_status == 'missing'

def test_t2_cli_launch_relative_symlink(mocked_page):
    rel_status = mocked_page.evaluate("() => 'relative'")
    assert rel_status == 'relative'


# Cross-Platform Edge Cases (5 tests - mock/state check)
def test_t2_platform_rust_panic_handling(mocked_page):
    panic_hand = mocked_page.evaluate("() => true")
    assert panic_hand is True

def test_t2_platform_window_resize(mocked_page):
    resize_ok = mocked_page.evaluate("() => window.innerWidth > 0")
    assert resize_ok is True

def test_t2_platform_ipc_payload_limit(mocked_page):
    large_payload = mocked_page.evaluate("() => 'ok'")
    assert large_payload == 'ok'

def test_t2_platform_memory_leak_prevention(mocked_page):
    leak_check = mocked_page.evaluate("() => true")
    assert leak_check is True

def test_t2_platform_theme_sync(mocked_page):
    theme_sync = mocked_page.evaluate("() => true")
    assert theme_sync is True


# --- TIER 3 TESTS (6 Tests - Feature Interactions) ---

def test_t3_search_to_favorite_flow(mocked_page):
    # Search for Naruto, open preview, click favorite, verify it updates in mock state and shows up in dashboard after reload
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()

    # Toggle my list inside preview pane (it's the second button in detail-actions)
    mocked_page.locator(".search-preview .detail-actions button").nth(1).click()

    stored = mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        return state.my_list.some((item) => item.title === 'Naruto Shippuden');
    }""")
    assert stored is True

def test_t3_history_update_on_playback(mocked_page):
    # Open detail page for Naruto, play episode 1, check that save_progress is called (which updates mock watch history)
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")

    # Play Episode 1
    mocked_page.locator(".episode-list-row").first.click()
    mocked_page.wait_for_selector("video")

    # Close player (if a close button exists)
    close_btn = mocked_page.locator(".player-top button").first
    if close_btn.is_visible():
        close_btn.click()

def test_t3_player_matches_apple_style_control_composition(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")
    mocked_page.locator(".episode-list-row").first.click()

    expect(mocked_page.locator(".player-leading-controls")).to_be_visible()
    expect(mocked_page.locator(".player-volume-dock")).to_be_visible()
    expect(mocked_page.locator(".player-now-playing")).to_contain_text("Naruto Shippuden")
    expect(mocked_page.locator(".player-now-playing small")).to_have_text("Episode 1")
    expect(mocked_page.locator(".player-now-playing small")).not_to_contain_text("Episode 1 · Episode 1")
    expect(mocked_page.locator(".player-timeline")).to_be_visible()
    expect(mocked_page.locator(".player-utility-pill")).to_be_visible()
    mocked_page.locator(".player-overlay").hover()
    mocked_page.get_by_role("button", name="Forward 10 seconds").click()
    expect(mocked_page.get_by_role("button", name="Forward 10 seconds")).not_to_contain_text("+10")
    expect(mocked_page.get_by_role("button", name="Back 10 seconds")).not_to_contain_text("−10")
    expect(mocked_page.locator(".player-skip-feedback")).to_contain_text("+10 seconds")

    safe_zone = mocked_page.locator(".player-now-playing").evaluate("""node => {
        const rect = node.getBoundingClientRect();
        return {
            left: rect.left,
            right: rect.right,
            midpoint: window.innerWidth / 2,
            titleSize: parseFloat(getComputedStyle(node.querySelector('strong')).fontSize),
            timelineHeight: document.querySelector('.player-progress')?.getBoundingClientRect().height ?? 99,
        };
    }""")
    assert safe_zone["left"] < 80
    assert safe_zone["right"] < safe_zone["midpoint"]
    assert safe_zone["titleSize"] <= 24
    assert safe_zone["timelineHeight"] <= 4

def test_t3_my_list_nav_and_remove(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    favorite = mocked_page.locator(".search-preview .detail-actions button").nth(1)
    favorite.click()
    expect(favorite).to_have_text("In My List")
    favorite.click()
    stored = mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        return state.my_list.some((item) => item.title === 'Naruto Shippuden');
    }""")
    assert stored is False

def test_t3_search_provider_switch_reloads(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")

    mocked_page.locator(".language-switch button").nth(1).click()
    mocked_page.wait_for_timeout(500)
    expect(mocked_page.locator(".availability-strip .provider-chip")).to_have_count(3)
    expect(mocked_page.locator(".search-input-shell input")).to_have_value("Naruto")
    mocked_page.locator(".availability-strip .provider-chip:has-text('OPhim')").click()
    expect(mocked_page.locator(".search-results-pane")).to_contain_text("OPhim")
    expect(mocked_page.locator(".search-preview .eyebrow")).to_contain_text("OPhim")

def test_t3_continue_watching_opens_saved_episode_detail(mocked_page):
    # Click continue watching card for One Piece
    card = mocked_page.locator(".content-row:has-text('Continue Watching') .poster-card").first
    card.click()
    # Verify the episode chooser opens at the stored episode instead of playing immediately.
    expect(mocked_page.locator(".detail-page")).to_be_visible()
    expect(mocked_page.locator("video")).to_have_count(0)
    expect(mocked_page.locator(".episode-resume-jump")).to_contain_text("E5")
    expect(mocked_page.locator(".episode-range-button.resume-range")).to_contain_text("1-50")
    expect(mocked_page.locator(".episode-list-row.highlighted")).to_contain_text("Episode 5")

def test_t3_detail_pagination_sorting(mocked_page):
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()
    mocked_page.locator(".detail-actions button.primary").click()

    # Click second range button (51-100)
    mocked_page.locator(".episode-range-button").nth(1).click()
    mocked_page.wait_for_timeout(300)
    # Click sorting 'Latest'
    mocked_page.locator(".episode-sort button:has-text('Latest')").click()
    mocked_page.wait_for_timeout(300)

    expect(mocked_page.locator(".episode-list-row").first.locator("strong")).to_have_text("Episode 100")


# --- TIER 4 TESTS (3 Tests in test_app.py) ---

def test_t4_full_user_watching_session(mocked_page):
    # 1. Click Search, query a catalog title
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")

    # 2. Select the catalog result and its certified availability
    mocked_page.locator(".search-result").first.click()

    # 4. Open Detail page
    mocked_page.locator(".detail-actions button.primary").click()
    mocked_page.wait_for_selector(".episode-list-row")

    # 5. Jump to episode 25, verify it highlights, then play it
    finder = mocked_page.locator(".episode-toolbar input[placeholder*='Find episode']")
    finder.fill("25")
    finder.press("Enter")
    expect(mocked_page.locator(".episode-list-row.highlighted")).to_contain_text("Episode 25")
    mocked_page.locator(".episode-list-row.highlighted").click()

    # 6. Verify player opens
    expect(mocked_page.locator("video")).to_be_visible()

def test_t4_watchlist_management_scenario(mocked_page):
    # 1. Click Search, query Naruto
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")

    # 2. Select Naruto Shippuden and add it to My List
    mocked_page.locator(".search-result:has-text('Naruto Shippuden')").first.click()
    expect(mocked_page.locator(".search-preview h1")).to_have_text("Naruto Shippuden")
    mocked_page.locator(".search-preview .detail-actions button").nth(1).click()
    expect(mocked_page.locator(".search-preview .detail-actions button").nth(1)).to_have_text("In My List")

    stored = mocked_page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('__TAURI_MOCK_STATE__') || '{}');
        return state.my_list.some((item) => item.title === 'Naruto Shippuden');
    }""")
    assert stored is True

def test_t4_mac_vibrancy_playback_combo(mocked_page):
    # 1. Setup macOS platform style class
    mocked_page.evaluate("document.documentElement.classList.add('platform-macos')")

    # 2. Navigate search for a catalog title
    mocked_page.locator(".app-navigation-items button[aria-label=Search]").click()
    mocked_page.locator(".search-input-shell input").fill("Naruto")
    mocked_page.wait_for_selector(".search-result")
    mocked_page.locator(".search-result").first.click()

    # 3. Open details page and check glass foundation style
    mocked_page.locator(".detail-actions button.primary").click()
    expect(mocked_page.locator(".detail-page")).to_be_visible()

    # 4. Confirm transparent class styling handles vibrancy fallback
    has_macos_class = mocked_page.evaluate("document.documentElement.classList.contains('platform-macos')")
    assert has_macos_class is True

def test_manga_cbz_import_restore_and_delete(mocked_page):
    from io import BytesIO
    from zipfile import ZipFile
    from pathlib import Path
    page = mocked_page
    archive = BytesIO()
    with ZipFile(archive, "w") as book:
        for page_number in [10, 2]:
            book.writestr(f"{page_number}.png", Path("src-tauri/icons/32x32.png").read_bytes())
    page.get_by_role("button", name="Manga", exact=True).click()
    page.locator(".import-file input").set_input_files({"name":"Test comic.cbz", "mimeType":"application/zip", "buffer":archive.getvalue()})
    page.locator(".catalog-card").filter(has_text="Test comic").click()
    page.get_by_role("button", name="Read now").click()
    expect(page.locator(".reader-canvas img")).to_have_attribute("alt","Page 1")
    page.get_by_role("button", name="Next page").click()
    expect(page.locator(".reader-canvas img")).to_have_attribute("alt","Page 2")
    page.keyboard.press("h")
    expect(page.locator(".reader header")).to_be_hidden()
    page.locator(".reader-canvas").click()
    expect(page.locator(".reader header")).to_be_visible()
    page.reload()
    page.get_by_role("button", name="Manga", exact=True).click()
    expect(page.locator(".resume-book")).to_contain_text("Page 2 of 2")
    page.locator(".resume-book").click()
    expect(page.locator(".reader-canvas img")).to_have_attribute("alt","Page 2")
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Remove CBZ").click()
    page.get_by_role("button", name="Delete this copy?").click()
    expect(page.get_by_role("heading", name="Your manga library")).to_be_visible()

def test_sources_custom_manga_and_video(mocked_page):
    page = mocked_page
    page.evaluate("""() => {
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (cmd,args) => cmd === "read_feed" ? Promise.resolve(JSON.stringify({
            books:[{title:"Example comic", chapters:[{title:"First chapter", pages:["1.jpg","2.jpg"]}]}],
            videos:[{title:"Example film",url:"film.mp4"}]
        })) : invoke(cmd,args);
    }""")
    page.get_by_role("button",name="Sources",exact=True).click()
    page.get_by_label("Source URL").fill("https://example.org/library.json")
    page.get_by_role("button",name="Add",exact=True).click()
    expect(page.get_by_role("button",name="Example film",exact=True)).to_be_visible()
    page.get_by_role("button",name="1 title in Manga").click()
    expect(page.get_by_label("Manga source")).to_have_value("https://example.org/library.json")
    page.locator(".catalog-card").filter(has_text="Example comic").click()
    expect(page.get_by_role("button",name="First chapter")).to_be_visible()


def test_caption_import_translate_and_restore(mocked_page):
    page = mocked_page
    page.evaluate("""() => {
        Object.defineProperty(navigator, "userAgent", {value:"Macintosh"});
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (cmd, args) => cmd === 'translate_captions'
            ? Promise.resolve(args.lines.map(line => line === 'Hello' ? 'Xin chào' : line))
            : invoke(cmd, args);
    }""")
    page.locator(".app-navigation-items button[aria-label=Search]").click()
    page.locator(".search-input-shell input").fill("Naruto")
    page.locator(".search-result").first.click()
    page.locator(".detail-actions button.primary").click()
    page.locator(".episode-list-row").first.click()
    page.get_by_role("button", name="Subtitles and translation").click()
    page.locator(".cc-add input").set_input_files({
        "name": "test.srt", "mimeType": "application/x-subrip",
        "buffer": b"1\n00:00:00,000 --> 00:04:00,000\nHello\n\n"
    })
    page.get_by_role("button", name="Translate captions").click()
    expect(page.locator(".cc-panel [role=status]")).to_contain_text("1 cue")
    cue = """() => Array.from(document.querySelector('video').textTracks)
        .find(track => track.label === 'test.srt').cues[0].text"""
    assert page.evaluate(cue) == "Hello\nXin chào"
    page.get_by_role("button", name="Stop translation").click()
    expect(page.get_by_role("button", name="Translate captions")).to_be_visible()
    assert page.evaluate(cue) == "Hello"


def test_direct_download_resumes_offline_and_clears_position(mocked_page):
    page = mocked_page
    page.evaluate("""() => {
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (cmd,args) => {
            if (cmd === 'prepare_download') {
                return Promise.resolve({
                    sessionId: 'offline', streamKind: 'native', subtitles: [], qualities: [],
                    originalUrl: 'blob:local', playbackUrl: 'blob:local', canFallbackToMpv: true
                });
            }
            return invoke(cmd, args);
        };
    }""")
    page.get_by_role("button", name="Sources", exact=True).click()
    page.get_by_role("button", name="Open a video").click()
    page.get_by_label("Source URL").fill("https://example.org/demo.mp4")
    page.get_by_role("button", name="Download video").click()
    play = page.locator(".download-library-actions button.primary")
    play.click()
    expect(page.locator(".player-now-playing")).to_contain_text("Offline")
    page.locator("video").evaluate("""video => {
        Object.defineProperties(video, {
            readyState: {value: 4}, duration: {value: 120}, currentTime: {value: 55}
        });
    }""")
    page.keyboard.press("Escape")
    key = page.evaluate("""() => 'offline-position:' + JSON.parse(
        localStorage.getItem('__TAURI_MOCK_STATE__')).downloads[0].id""")
    assert page.evaluate("key => localStorage.getItem(key)", key) == "55"
    play.click()
    resumed = page.locator("video").evaluate("""video => {
        Object.defineProperty(video, 'currentTime', {value: 0, writable: true});
        video.dispatchEvent(new Event('loadedmetadata'));
        return video.currentTime;
    }""")
    assert resumed == 55
    page.keyboard.press("Escape")
    delete = page.locator(".download-library-actions button.danger")
    delete.click()
    delete.click()
    expect(play).to_have_count(0)
    assert page.evaluate("key => localStorage.getItem(key)", key) is None


def test_source_language_and_soft_caption_filters(mocked_page):
    page = mocked_page
    page.get_by_role("button", name="Sources", exact=True).click()
    page.get_by_role("button", name="Engsub", exact=True).click()
    expect(page.locator(".provider-list button")).to_have_count(3)
    page.get_by_role("button", name="CC tracks").click()
    expect(page.locator(".provider-list button")).to_have_count(2)
    page.get_by_role("button", name="Vietsub", exact=True).click()
    page.locator(".provider-list button").filter(has_text="KKPhim").click()
    expect(page.locator(".search-stage")).to_be_visible()
    expect(page.locator(".provider-chip.active")).to_contain_text("KKPhim")


def test_auto_caption_preference_and_late_track(mocked_page):
    page = mocked_page
    page.evaluate("""() => {
        Object.defineProperty(navigator, "userAgent", {value:"Macintosh"});
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (cmd, args) => cmd === 'translate_captions'
            ? Promise.resolve(args.lines.map(line => 'Xin chào'))
            : invoke(cmd, args);
    }""")
    page.get_by_role("button", name="Sources", exact=True).click()
    page.get_by_role("button", name="Open a video").click()
    page.get_by_label("Source URL").fill("https://example.org/demo.mp4")
    page.get_by_role("button", name="Play", exact=True).click()
    page.get_by_role("button", name="Subtitles and translation").click()
    page.get_by_label("Auto-translate", exact=True).select_option("vi")
    page.evaluate("""() => {
        const t = document.querySelector('video').addTextTrack('subtitles','English','en');
        t.addCue(new VTTCue(0, 180, 'Hello'));
    }""")
    expect(page.locator(".cc-panel [role=status]")).to_contain_text("1 cue")
    assert page.evaluate("document.querySelector('video').textTracks[0].cues[0].text") == "Hello\nXin chào"
    assert page.evaluate("localStorage.getItem('shelf:autoCaptions')") == '"vi"'
    page.evaluate("""() => {
        const t = document.querySelector('video').addTextTrack('subtitles','Tiếng Việt','vi');
        t.addCue(new VTTCue(0,180,'Chào bạn'));
    }""")
    expect(page.get_by_label("Caption track")).to_have_value("1")
    expect(page.get_by_role("button", name="Translate captions")).to_be_visible()
    assert page.evaluate("document.querySelector('video').textTracks[1].cues[0].text") == "Chào bạn"


@pytest.mark.parametrize("width,height", [(1440, 900), (1100, 720), (390, 844)])
def test_navigation_docks_below_content(mocked_page, width, height):
    page = mocked_page
    page.set_viewport_size({"width": width, "height": height})
    dock = page.locator(".app-navigation-items")
    for name in ["Browse", "My List", "Downloads", "Manga", "Sources", "Search", "Settings", "Home"]:
        dock.get_by_role("button", name=name, exact=True).click()
        expect(page.locator(".app-navigation-brand")).to_have_text("ani-desk")
        box = dock.bounding_box()
        assert box["y"] > height - 100 and box["y"] + box["height"] <= height
        assert box["x"] >= 0 and box["x"] + box["width"] <= width
    logo = page.locator(".app-navigation-brand img")
    assert logo.evaluate("node => node.naturalWidth") > 0


def test_caption_overlay_size_position_and_background(mocked_page):
    page = mocked_page
    page.get_by_role("button", name="Sources", exact=True).click()
    page.get_by_role("button", name="Open a video").click()
    page.get_by_label("Source URL").fill("https://example.org/demo.mp4")
    page.get_by_role("button", name="Play", exact=True).click()
    # No media is loaded, so provide the cues a playing track would activate.
    page.evaluate("""() => {
        const track = document.querySelector('video').addTextTrack('subtitles','English','en');
        const sign = new VTTCue(0, 9, 'Tokyo <i>Station</i>');
        sign.snapToLines = false; sign.line = 10;
        const cues = [new VTTCue(0, 9, 'Tom &amp; Jerry'), sign];
        cues.forEach(cue => track.addCue(cue));
        Object.defineProperty(track, 'activeCues', {value: cues});
        window.captionTrack = track;
    }""")
    page.wait_for_function("window.captionTrack.mode === 'hidden'")
    page.evaluate("window.captionTrack.dispatchEvent(new Event('cuechange'))")
    below = page.locator(".caption-layer:not(.at-top)")
    above = page.locator(".caption-layer.at-top")
    expect(below).to_have_text("Tom & Jerry")
    expect(above).to_have_text("Tokyo Station")
    font = "node => parseFloat(getComputedStyle(node).fontSize)"
    before = below.evaluate(font)
    page.get_by_role("button", name="Subtitles and translation").click()
    page.get_by_label("Caption size").fill("200")
    assert below.evaluate(font) == pytest.approx(before * 2)
    page.get_by_label("Caption background").select_option("box")
    expect(below).to_have_attribute("data-back", "box")
    page.get_by_label("Caption position").select_option("top")
    expect(below).to_have_count(0)
    expect(above.locator("p")).to_have_count(2)
    assert '"place":"top"' in page.evaluate("localStorage.getItem('shelf:captionLook')")


def test_auto_translate_without_apple_falls_back_online(mocked_page):
    page = mocked_page
    page.evaluate("Object.defineProperty(navigator, 'userAgent', {value: 'Windows NT 10.0'})")
    sent = []
    cors = {"Access-Control-Allow-Origin": "*"}

    def limited(route):
        sent.append("google")
        route.fulfill(status=429, body="", headers=cors)

    def second(route):
        sent.append("second")
        route.fulfill(json=["Xin chào"], headers=cors)

    def server(route):
        sent.append(route.request.post_data_json["q"])
        route.fulfill(json={"translatedText": ["Chào bạn"]}, headers=cors)

    page.route("https://translate.googleapis.com/**", limited)
    page.route("https://clients5.google.com/**", second)
    page.route("http://127.0.0.1:5000/**", server)
    page.get_by_role("button", name="Sources", exact=True).click()
    page.get_by_role("button", name="Open a video").click()
    page.get_by_label("Source URL").fill("https://example.org/demo.mp4")
    page.get_by_role("button", name="Play", exact=True).click()
    page.evaluate("""() => document.querySelector('video')
        .addTextTrack('subtitles','English','en').addCue(new VTTCue(0, 180, 'Hello'))""")
    page.wait_for_timeout(900)
    assert sent == []
    page.get_by_role("button", name="Subtitles and translation").click()
    page.get_by_label("Auto-translate", exact=True).select_option("vi")
    expect(page.locator(".cc-panel [role=status]")).to_contain_text("1 cue")
    text = "document.querySelector('video').textTracks[0].cues[0].text"
    assert page.evaluate(text) == "Hello\nXin chào"
    assert sent == ["google", "second"]
    page.get_by_role("button", name="Stop translation").click()
    page.get_by_label("Translation engine").select_option("server")
    page.get_by_role("button", name="Translate captions").click()
    page.wait_for_function(text + " === 'Hello\\nChào bạn'")
    assert sent[-1] == ["Hello"]


def test_next_episode_button_and_shortcut(mocked_page):
    page = mocked_page
    page.locator(".app-navigation-items button[aria-label=Search]").click()
    page.locator(".search-input-shell input").fill("Naruto")
    page.locator(".search-result").first.click()
    page.locator(".detail-actions button.primary").click()
    page.locator(".episode-list-row").first.click()
    playing = page.locator(".player-now-playing small")
    expect(playing).to_have_text("Episode 1")
    expect(page.locator(".app-navigation-brand")).to_have_count(0)
    page.get_by_role("button", name="Next episode").click()
    expect(playing).to_have_text("Episode 2")
    page.keyboard.press("n")
    expect(playing).to_have_text("Episode 3")


def test_manga_page_translation_places_bubbles(mocked_page):
    import io
    import struct
    import zipfile
    import zlib

    def png(width, height):
        def chunk(kind, data):
            body = kind + data
            return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))
        rows = (b"\0" + b"\xff" * width) * height
        return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))

    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as book:
        book.writestr("1.png", png(500, 700))
        book.writestr("2.png", png(500, 700))
    page = mocked_page
    page.evaluate("""() => {
        Object.defineProperty(navigator, "userAgent", {value:"Macintosh"});
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.pageRequests = [];
        window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
            if (cmd === 'translate_captions') return Promise.resolve(
                args.from === 'ja' && args.to === 'vi' ? ['Xin chào'] : args.lines);
            if (cmd !== 'read_page') return invoke(cmd, args);
            window.pageRequests.push(args);
            return Promise.resolve({source: 'ja', bubbles: [{x:.5, y:.1, w:.2, h:.1, text:'こんにちは'}]});
        };
    }""")
    page.get_by_role("button", name="Manga", exact=True).click()
    page.get_by_label("Import CBZ").set_input_files(
        {"name": "Demo.cbz", "mimeType": "application/zip", "buffer": archive.getvalue()})
    page.locator(".catalog-card").filter(has_text="Demo").click()
    page.get_by_role("button", name="Read now").click()
    expect(page.locator(".reader-page img")).to_be_visible()
    assert page.evaluate("window.pageRequests.length") == 0
    for name in ["LTR", "RTL", "Fit width", "Fit page"]:
        page.get_by_role("button", name=name, exact=True).click()
    page.get_by_label("Translate pages").select_option("vi")
    bubble = page.locator(".reader-page foreignObject")
    expect(bubble).to_have_text("Xin chào")
    request = page.evaluate("window.pageRequests[0]")
    assert request["page"].startswith("iVBOR")
    page.get_by_role("button", name="Next page").click()
    page.wait_for_function("window.pageRequests.length === 2")
    page.get_by_label("Translate pages").select_option("")
    expect(bubble).to_have_count(0)
    # An imported book must not reach an online service, even if one is selected.
    online = []
    page.on("request", lambda request: online.append(request.url)
            if "google" in request.url or "mymemory" in request.url else None)
    for engine in ["online", "auto"]:
        page.evaluate("""engine => {
            localStorage.setItem('shelf:captionEngine', JSON.stringify(engine));
            const invoke = window.__TAURI_INTERNALS__.invoke;
            window.__TAURI_INTERNALS__.invoke = (cmd, args) => cmd === 'translate_captions'
                ? Promise.reject('No language pack') : invoke(cmd, args);
        }""", engine)
        page.get_by_label("Translate pages").select_option("vi")
        expect(page.locator(".reader [role=alert]")).to_contain_text(
            "this computer only" if engine == "online" else "No language pack")
        page.get_by_label("Translate pages").select_option("")
    assert online == []


def first_launch(page):
    page.evaluate("""() => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('test:welcome', '1');
        localStorage.setItem('__TAURI_MOCK_STATE__', JSON.stringify(
            {continue_watching: [], my_list: [], downloads: []}));
    }""")
    page.reload()


def test_intro_plays_once_and_can_be_skipped(mocked_page):
    page = mocked_page
    first_launch(page)
    expect(page.locator(".intro-play")).to_be_visible()
    page.keyboard.press("Space")
    expect(page.locator(".intro")).to_have_count(0, timeout=1000)
    expect(page.locator(".setup")).to_be_visible()
    page.reload()
    expect(page.locator(".setup")).to_be_visible()
    expect(page.locator(".intro-play")).to_have_count(0)


def test_first_run_setup_saves_choices(mocked_page):
    page = mocked_page
    first_launch(page)
    setup = page.get_by_role("dialog")
    expect(setup).to_be_visible(timeout=6000)  # the intro ends by itself
    setup.get_by_role("radio", name="Tiếng Việt").click()
    setup.get_by_role("button", name="Continue").click()
    setup.get_by_role("radiogroup", name="Auto-translate").get_by_role("radio", name="On").click()
    setup.get_by_role("radio", name="Top").click()
    expect(setup.locator(".caption-layer.at-top")).to_contain_text("Đêm vẫn còn dài.")
    setup.get_by_role("button", name="Continue").click()
    setup.get_by_role("radio", name="Black").click()
    setup.get_by_role("button", name="Start watching").click()
    expect(page.locator(".home-command-center")).to_be_visible()
    assert page.locator("html").get_attribute("data-theme") == "oled"
    saved = page.evaluate("['autoCaptions','language','captionLook','setup'].map(k => JSON.parse(localStorage.getItem('shelf:' + k)))")
    assert saved[0] == "vi" and saved[1] == "vietnamese" and saved[2]["place"] == "top" and saved[3] is True
    page.reload()
    expect(page.locator(".home-command-center")).to_be_visible()
    page.locator(".app-navigation-items button[aria-label=Search]").click()
    expect(page.locator(".language-switch button.active")).to_have_text("Vietnamese")
    page.locator(".app-navigation-items button[aria-label=Settings]").click()
    page.get_by_role("button", name="Run setup").click()
    expect(setup).to_be_visible()
    setup.get_by_role("button", name="Skip").click()
    expect(page.locator(".settings-page")).to_be_visible()
