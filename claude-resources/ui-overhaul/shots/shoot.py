"""Screenshot clipvault pages on a running dev library, desktop and 375 px phone.

    uv run --with playwright python shoot.py OUT_DIR PATH [PATH ...]

Each PATH is a page path with its query (e.g. /encoding?tab=results). clipvault must be running
on 127.0.0.1:8642 with the dev-library password. Optional per-path actions: PATH::step;step runs
steps first: click=Name clicks that button, check=N ticks the first N checkboxes.
"""
import os
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:8642"
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/opt/pw-browsers/chromium"))
    for label, viewport in (("desktop", {"width": 1280, "height": 860}), ("phone", {"width": 375, "height": 812})):
        page = browser.new_page(viewport=viewport, device_scale_factor=2)
        page.goto(URL + "/login")
        page.get_by_label("Password").fill("dev-library")
        page.get_by_role("button", name="Log in").click()
        page.wait_for_url(URL + "/add")
        for spec in sys.argv[2:]:
            path, _, action = spec.partition("::")
            page.goto(URL + path)
            page.wait_for_timeout(1500)
            for step in filter(None, action.split(";")):
                if step.startswith("click="):
                    page.get_by_role("button", name=step[6:]).first.click()
                elif step.startswith("check="):
                    for box in page.get_by_role("checkbox").all()[: int(step[6:])]:
                        box.click()
                page.wait_for_timeout(800)
            name = re.sub(r"[^a-z0-9]+", "-", (path + "-" + action).lower()).strip("-")
            page.screenshot(path=str(out / f"{name}-{label}.png"), full_page=True)
        page.close()
    browser.close()
