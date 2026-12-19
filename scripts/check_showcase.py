"""Run with Python Playwright and Chromium installed, from the repository root."""
from pathlib import Path
import os
import csv
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.getenv('BROWSER_CHANNEL'))
    for width in [390, 1200]:
        page = browser.new_page(viewport={"width": width, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(error))
        page.goto(Path('showcase/index.html').resolve().as_uri())
        score = page.inner_text('#score')
        assert float(score) > 0
        assert page.locator('#factors .row').count() == 5
        page.click('#stress')
        assert float(page.inner_text('#score')) > float(score)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if width == 1200:
            page.screenshot(path='docs/scenario.png', full_page=True)
        page.click('#reset')
        assert page.inner_text('#score') == score
        for control in ['cash','capital','growth']:
            page.press('#'+control, 'End')
        assert 0 <= float(page.inner_text('#score')) <= 100
        page.click('[data-panel=study]')
        assert page.inner_text('#tp') == '32' and page.inner_text('#precision') == '37.6%'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if width == 1200:
            page.screenshot(path='docs/research.png', full_page=True)
        page.click('[data-cut="1"]')
        assert page.inner_text('#tp') == '15' and page.inner_text('#fp') == '7'
        with page.expect_download() as download:
            page.click('#export')
        with download.value.path().open(newline='') as stream:
            selected, comparison = csv.DictReader(stream)
        assert float(selected['cutoff']) < float(comparison['cutoff']) == 0.5
        for row, hits, flagged in [(selected, 32, 85), (comparison, 15, 22)]:
            assert int(row['flagged']) == flagged
            assert int(row['true_positives']) == hits
            assert int(row['false_negatives']) == 44 - hits
            assert int(row['false_positives']) == flagged - hits
            assert int(row['true_negatives']) == 1320 - (flagged - hits)
            assert float(row['precision']) == hits / flagged
            assert float(row['recall']) == hits / 44
        assert not errors, errors
        page.close()
        print(width, 'passed')
    browser.close()
