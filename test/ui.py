"""Drive the built page in a real browser: draw, link, grade, assign, export."""
import pathlib, sys
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
shots = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp")
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    pg = b.new_page(viewport={"width": 1280, "height": 780}, accept_downloads=True)
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.goto((root / "dist/blockmesh-studio.html").as_uri())
    pg.screenshot(path=shots / "step.png")
    for name in ["Lid-driven cavity", "Axisymmetric pipe", "Curved channel (arcs)"]:
        pg.select_option("#examples", name)
        assert pg.inner_text("#status") == "Ready to export", (name, pg.inner_text("#status"))
    pg.screenshot(path=shots / "arc.png")
    pg.click("#bNew"); pg.fill("#snap", "0.25"); pg.press("#snap", "Tab")
    box = pg.locator("#cv").bounding_box()
    scale = 0.82 * min(box["width"], box["height"])
    # learn the view transform from the hint read-out
    def screen(x, y):
        box = pg.locator("#cv").bounding_box()
        s = scale
        return box["x"] + box["width"] / 2 + (x - .5) * s, box["y"] + box["height"] / 2 - (y - .5) * s
    def drag(a, c):
        pg.mouse.move(*screen(*a)); pg.mouse.down(); pg.mouse.move(*screen(*c), steps=5); pg.mouse.up()
    pg.click("[data-tool=rect]"); drag((0, 0), (0.5, 0.5))
    pg.click("[data-tool=extrude]"); drag((0.5, 0.25), (1.0, 0.25))
    state = lambda: pg.evaluate("JSON.parse(localStorage.getItem('blockmesh-studio-project'))")
    s = state(); assert len(s["blocks"]) == 2 and len(s["points"]) == 6, s
    pg.click("[data-tool=select]")
    pg.mouse.click(*screen(0, 0.25))                       # left edge
    pg.get_by_label("Cells").fill("33"); pg.get_by_label("Cells").press("Tab")
    s = state(); assert sorted(e["n"] for e in s["edges"].values()).count(33) == 3, "count did not propagate"
    pg.get_by_label("Patch", exact=True).select_option(label="New patch…")
    assert len(state()["patches"]) == 1
    pg.click("#bUndo"); assert len(state()["patches"]) == 0
    pg.click("#bRedo"); assert len(state()["patches"]) == 1
    pg.mouse.click(*screen(0.25, 0))                       # bottom edge -> arc
    pg.get_by_label("Shape").select_option("arc")
    assert any(e["curve"] for e in state()["edges"].values())
    pg.click("#bDict")
    d = pg.inner_text("#dict")
    assert "hex (" in d and "arc " in d and "patch1" in d and "frontAndBack" in d, d
    with pg.expect_download() as dl: pg.click("#bDown")
    assert dl.value.suggested_filename == "blockMeshDict"
    with pg.expect_download() as dl: pg.click("#bSave")
    proj = shots / "p.json"; dl.value.save_as(proj)
    pg.click("#bNew"); assert not state()["blocks"]
    pg.set_input_files("#file", proj)
    pg.wait_for_function("JSON.parse(localStorage.getItem('blockmesh-studio-project')).blocks.length === 2")
    pg.screenshot(path=shots / "drawn.png")
    pg.click("#bNew"); pg.click("[data-tool=quad]")
    for c in [(0, 0), (1, 0), (0.75, 0.75), (0, 0.5)]: pg.mouse.click(*screen(*c))
    assert len(state()["blocks"]) == 1, "four-point block"
    pg.click("[data-tool=select]"); pg.mouse.click(*screen(0.25, 0.25)); pg.locator("#cv").press("Delete")
    assert not state()["blocks"], "delete block"
    pg.click("#bUndo"); pg.mouse.click(*screen(0.5, 0))
    pg.get_by_label("Expansion").fill("5"); pg.get_by_label("Expansion").press("Tab")
    assert any(e["g"][0][2] in (5, 0.2) for e in state()["edges"].values())
    pg.screenshot(path=shots / "graded.png")
    pg.select_option("#examples", "Lid-driven cavity"); pg.click("#bFit")
    pg.select_option("#examples", "Backward-facing step")
    b2 = pg.locator("#cv").bounding_box()
    k = 0.82 * min(b2["width"] / 8, b2["height"] / 2)
    pg.mouse.click(b2["x"] + b2["width"] / 2 + (-2 - 2) * k, b2["y"] + b2["height"] / 2 - (1.3 - 1) * k)  # inlet edge
    pg.get_by_label("Approach").select_option("sstLow")
    before = state()
    pg.click("#bWall"); after = state()
    assert after["edges"] != before["edges"], "wall sizing did nothing"
    assert pg.inner_text("#status") == "Ready to export"
    pg.screenshot(path=shots / "wall.png")
    pg.click("#b3d"); pg.wait_for_timeout(500); pg.screenshot(path=shots / "3d-step.png")
    pg.select_option("#examples", "Axisymmetric pipe"); pg.check("#o3revolve"); pg.wait_for_timeout(500)
    pg.screenshot(path=shots / "3d-pipe.png")
    pg.select_option("#examples", "Curved channel (arcs)"); pg.wait_for_timeout(500); pg.screenshot(path=shots / "3d-arc.png")
    pg.click("#b2d")
    # circle and triangle on a plain project, without replacing what is there
    pg.click("#bNew"); pg.fill("#snap", "0.05"); pg.press("#snap", "Tab")
    pg.click("[data-tool=circle]"); drag((0.3, 0.5), (0.55, 0.5))
    assert len(state()["blocks"]) == 5, state()["blocks"]
    pg.get_by_label("Patch", exact=True).select_option(label="New patch…")
    assert len(state()["boundary"]) == 4
    pg.click("[data-tool=triangle]")
    for c in [(0.7, 0.2), (1.0, 0.2), (0.85, 0.6)]: pg.mouse.click(*screen(*c))
    assert len(state()["blocks"]) == 8 and "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    pg.click("[data-tool=select]"); pg.screenshot(path=shots / "shapes.png")
    # chemical engineering features
    for name in ["Pipe (O-grid)", "Pipe with solid wall (conjugate heat)", "Porous plug in a channel", "Channel with a baffle"]:
        pg.select_option("#examples", name)
        assert "error" not in pg.inner_text("#status"), (name, pg.inner_text("#status"))
    pg.select_option("#examples", "Pipe with solid wall (conjugate heat)"); pg.wait_for_timeout(300)
    pg.screenshot(path=shots / "ogrid.png")
    pg.click("#b3d"); pg.wait_for_timeout(500); pg.screenshot(path=shots / "ogrid3d.png"); pg.click("#b2d")
    pg.select_option("#examples", "Porous plug in a channel"); pg.screenshot(path=shots / "porous.png")
    pg.click("#bTools")
    assert "explicitPorositySource" not in pg.inner_text("#filetext")
    pg.select_option("#tbody select", "system/fvOptions"); assert "DarcyForchheimer" in pg.inner_text("#filetext")
    with pg.expect_download() as dl: pg.click("#bZip")
    z = shots / "case.zip"; dl.value.save_as(z)
    import zipfile
    zf = zipfile.ZipFile(z); assert zf.testzip() is None and "system/blockMeshDict" in zf.namelist()
    pg.click("#bTools"); pg.click("[data-tab=numbers]"); assert "Reynolds" in pg.inner_text("#tbody")
    pg.click("text=Use in k, epsilon and omega files"); assert "kqRWallFunction" not in errs
    assert set(state()["fields"]) == {"k", "epsilon", "omega"}
    pg.check("[data-field=U]"); pg.screenshot(path=shots / "fields.png")
    pg.click("[data-tab=grid]"); assert "coarse" in pg.inner_text("#tbody")
    for label, v in [("Cells, fine", 18000), ("Cells, medium", 8000), ("Cells, coarse", 4500), ("Result, fine", 6.063), ("Result, medium", 5.972), ("Result, coarse", 5.863)]:
        f = pg.locator("#tbody label", has_text=label).locator("input"); f.fill(str(v)); f.press("Tab")
    assert "1.53" in pg.inner_text("#tbody"), pg.inner_text("#tbody")
    pg.click("[data-tab=ogrid]"); pg.click("#bOgrid"); assert len(state()["blocks"]) == 5
    pg.click("#b2d")
    pg.set_viewport_size({"width": 420, "height": 800}); pg.screenshot(path=shots / "narrow.png")
    assert not errs, errs
    print("UI test passed")
    b.close()
