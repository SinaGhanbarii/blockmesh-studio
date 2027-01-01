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
    assert pg.locator("#start").is_visible() and pg.locator("#cards .example").count() == 8
    pg.screenshot(path=shots / "start.png"); pg.click("#bStartClose")
    pg.screenshot(path=shots / "step.png")
    for name in ["Lid-driven cavity", "Axisymmetric pipe", "Curved channel (arcs)"]:
        pg.select_option("#examples", name)
        assert pg.inner_text("#status") == "Ready to export", (name, pg.inner_text("#status"))
    pg.screenshot(path=shots / "arc.png")
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "0.25"); pg.press("#snap", "Tab")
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
    assert "on" in pg.locator("[data-tool=select]").get_attribute("class").split(), "did not return to Select"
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
    pg.click("#bNew"); pg.click("#bBlank"); assert not state()["blocks"]
    pg.set_input_files("#file", proj)
    pg.wait_for_function("JSON.parse(localStorage.getItem('blockmesh-studio-project')).blocks.length === 2")
    pg.screenshot(path=shots / "drawn.png")
    pg.click("#bNew"); pg.click("#bBlank"); pg.click("[data-tool=quad]")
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
    pg.click("[data-side=mesh]"); pg.get_by_label("Approach").select_option("sstLow")
    before = state()
    pg.click("#bWall"); after = state()
    assert after["edges"] != before["edges"], "wall sizing did nothing"
    assert pg.inner_text("#status") == "Ready to export"
    pg.screenshot(path=shots / "wall.png"); pg.click("[data-side=shape]")
    pg.click("#b3d"); pg.wait_for_timeout(500); pg.screenshot(path=shots / "3d-step.png")
    pg.select_option("#examples", "Axisymmetric pipe"); pg.check("#o3revolve"); pg.wait_for_timeout(500)
    pg.screenshot(path=shots / "3d-pipe.png")
    pg.select_option("#examples", "Curved channel (arcs)"); pg.wait_for_timeout(500); pg.screenshot(path=shots / "3d-arc.png")
    pg.click("#b2d")
    # circle and triangle on a plain project, without replacing what is there
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "0.05"); pg.press("#snap", "Tab")
    pg.click("[data-tool=circle]"); drag((0.3, 0.5), (0.55, 0.5))
    assert len(state()["blocks"]) == 5, state()["blocks"]
    pg.click("text=Select outline edges (for patches)")
    pg.get_by_label("Patch", exact=True).select_option(label="New patch…")
    assert len(state()["boundary"]) == 4
    pg.click("[data-tool=triangle]")
    for c in [(0.7, 0.2), (1.0, 0.2), (0.85, 0.6)]: pg.mouse.click(*screen(*c))
    assert len(state()["blocks"]) == 8 and "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    pg.click("[data-tool=select]"); pg.screenshot(path=shots / "shapes.png")
    # hollow circle, then drag whole objects
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "0.05"); pg.press("#snap", "Tab")
    pg.click("[data-tool=ring]"); drag((0.3, 0.5), (0.55, 0.5)); pg.mouse.click(*screen(0.4, 0.5))
    assert len(state()["blocks"]) == 4, state()["blocks"]
    pg.click("[data-tool=rect]"); drag((0.7, 0.4), (0.9, 0.6))
    xy = lambda: sorted((round(q["x"], 4), round(q["y"], 4)) for q in state()["points"])
    arcs = lambda: sorted((round(e["curve"]["pts"][0]["x"], 4), round(e["curve"]["pts"][0]["y"], 4)) for e in state()["edges"].values() if e["curve"])
    p0, a0 = xy(), arcs()
    pg.click("[data-tool=select]"); drag((0.3, 0.7), (0.3, 0.8))       # drag the ring by one of its blocks
    moved = lambda l: [(x, round(y + 0.1, 4)) for x, y in l if x < 0.6]
    assert [q for q in xy() if q[0] < 0.6] == sorted(moved(p0)), (p0, xy())
    assert arcs() == sorted(moved(a0)), (a0, arcs())
    assert [q for q in xy() if q[0] > 0.6] == [q for q in p0 if q[0] > 0.6], "other object moved"
    pg.click("#bUndo"); assert xy() == p0 and arcs() == a0
    pg.mouse.click(*screen(0.8, 0.5)); assert xy() == p0, "a click must not move"
    # dropping one square against another joins them
    pg.click("[data-tool=rect]"); drag((0.7, 0.1), (0.9, 0.3))
    n = len(state()["points"]); pg.click("[data-tool=select]"); drag((0.8, 0.2), (0.8, 0.3))
    assert len(state()["points"]) == n - 2, (n, len(state()["points"]))
    pg.screenshot(path=shots / "move.png")
    # copy, paste, duplicate, group, ungroup, as a new user would: draw, then drag at once
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "0.05"); pg.press("#snap", "Tab")
    pg.click("[data-tool=circle]"); drag((0.2, 0.5), (0.35, 0.5))
    p0 = xy(); drag((0.2, 0.5), (0.2, 0.6))
    assert len(state()["blocks"]) == 5 and xy() == sorted((x, round(y + 0.1, 4)) for x, y in p0), "circle did not move"
    pg.keyboard.press("Control+c"); pg.mouse.move(*screen(0.8, 0.6)); pg.keyboard.press("Control+v")
    assert len(state()["blocks"]) == 10 and len(state()["points"]) == 16 and "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    p1 = xy(); drag((0.2, 0.6), (0.2, 0.5))
    assert [q for q in xy() if q[0] > 0.5] == [q for q in p1 if q[0] > 0.5], "ungrouped copy moved"
    pg.keyboard.press("Control+a"); pg.keyboard.press("Control+g")
    assert len({b.get("group") for b in state()["blocks"]}) == 1 and state()["blocks"][0].get("group")
    p2 = xy(); drag((0.2, 0.5), (0.2, 0.4))
    assert xy() == sorted((x, round(y - 0.1, 4)) for x, y in p2), "group did not move together"
    pg.keyboard.press("Control+Shift+g"); assert not any(b.get("group") for b in state()["blocks"])
    pg.keyboard.press("Escape")
    p3 = xy(); drag((0.2, 0.4), (0.2, 0.5))
    assert [q for q in xy() if q[0] > 0.5] == [q for q in p3 if q[0] > 0.5], "still moving together after ungroup"
    pg.mouse.click(*screen(0.2, 0.5)); pg.click("button:has-text('Duplicate')")
    assert len(state()["blocks"]) == 15 and "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    pg.keyboard.press("Delete"); assert len(state()["blocks"]) == 10
    # Shift-drag boxes several shapes; dragging a rim moves the whole shape
    pg.keyboard.press("Escape"); pg.keyboard.down("Shift"); drag((-0.05, 0.9), (1.1, 0.1)); pg.keyboard.up("Shift")
    assert "10 block(s)" in pg.inner_text("#side"), pg.inner_text("#side")[:200]
    pg.keyboard.press("Escape"); p4 = xy(); drag((0.05, 0.5), (0.05, 0.6))
    assert len(state()["blocks"]) == 10 and xy() != p4, "dragging the rim did not move"
    pg.screenshot(path=shots / "group.png")
    # a coarse snap must not stop a shape from moving, and near corners still join
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "1"); pg.press("#snap", "Tab")
    pg.click("[data-tool=rect]"); drag((0, 0), (1, 1))
    p5 = xy(); drag((0.5, 0.5), (0.62, 0.5))
    assert xy() != p5 and abs(xy()[0][0] - 0.12) < 0.01, ("coarse snap blocked the move", xy())
    drag((0.5, 0.5), (0.385, 0.5)); assert abs(xy()[0][0]) < 1e-9, ("did not settle on the grid", xy())
    # exact size, rotate, mirror, resize handle, right-click menu
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "0.1"); pg.press("#snap", "Tab")
    pg.click("[data-tool=rect]"); drag((0.2, 0.2), (0.6, 0.4))
    ext = lambda: (min(q["x"] for q in state()["points"]), max(q["x"] for q in state()["points"]), min(q["y"] for q in state()["points"]), max(q["y"] for q in state()["points"]))
    near = lambda a, c: all(abs(x - y) < 1e-6 for x, y in zip(a, c))
    f = pg.get_by_label("Width"); f.fill("0.6"); f.press("Tab"); assert near(ext(), (0.2, 0.8, 0.2, 0.4)), ext()
    pg.click("#side >> text=Rotate 90°"); assert near(ext(), (0.4, 0.6, 0.0, 0.6)), ext()
    pg.click("#side >> text=Mirror ↔"); assert near(ext(), (0.4, 0.6, 0.0, 0.6)) and "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    x, y = screen(0.6, 0.6); pg.mouse.move(x + 13, y - 13); pg.mouse.down(); ex, ey = screen(0.8, 0.8); pg.mouse.move(ex + 13, ey - 13, steps=6); pg.mouse.up()
    assert near(ext(), (0.4, 0.8, 0.0, 0.8)), ext()
    pg.mouse.click(*screen(0.6, 0.4), button="right"); pg.click("#menu >> text=New patch")
    assert len(state()["boundary"]) == 4, state()["boundary"]
    pg.mouse.click(*screen(0.6, 0.4), button="right"); pg.screenshot(path=shots / "menu.png"); pg.click("#menu >> text=Duplicate")
    assert len(state()["blocks"]) == 2 and pg.locator("#menu").is_hidden()
    # legend, jump to a problem, help
    pg.select_option("#examples", "Lid-driven cavity")
    assert pg.locator("#patchkey button").count() >= 2
    pg.locator("#patchkey button").first.click(); pg.screenshot(path=shots / "legend.png")
    pg.click("#bNew"); pg.click("#bBlank"); pg.click("[data-tool=rect]"); drag((0, 0), (0.4, 0.4))
    pg.click("[data-side=case]"); pg.locator("#side .issue").first.click()
    pg.click("#bHelp"); assert pg.locator("#help").is_visible(); pg.screenshot(path=shots / "help.png"); pg.click("#bHelpClose")
    pg.click("#bAbout"); assert "0.2.0" in pg.inner_text("#about") and "not approved or endorsed" in pg.inner_text("#about"); pg.click("#bAboutClose")
    # a cube inside a ring, each with its own thickness
    pg.click("#bNew"); pg.click("#bBlank"); pg.fill("#snap", "0.05"); pg.press("#snap", "Tab")
    pg.click("[data-tool=ring]"); drag((0.5, 0.5), (1.0, 0.5)); pg.mouse.click(*screen(0.8, 0.5))
    f = pg.get_by_label("Shape thickness"); f.fill("2"); f.press("Tab")
    pg.click("[data-tool=rect]"); drag((0.4, 0.4), (0.6, 0.6))
    f = pg.get_by_label("Shape thickness"); f.fill("0.2"); f.press("Tab")
    hs = sorted(b.get("h") for b in state()["blocks"]); assert hs == [0.2, 2, 2, 2, 2], hs
    assert "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    pg.click("text=3D view"); pg.uncheck("#o3walls"); pg.screenshot(path=shots / "thick.png"); pg.check("#o3walls"); pg.click("text=2D edit")
    # a cube in a pipe: layers along z with the centre block solid in the middle one
    pg.click("#bTools"); pg.click("[data-tab=body]"); pg.screenshot(path=shots / "bodyform.png"); pg.click("#bBody")
    s = state(); assert len(s["layers"]) == 3 and [b.get("off") for b in s["blocks"]].count([1]) == 1, s["layers"]
    assert "error" not in pg.inner_text("#status"), pg.inner_text("#status")
    pg.screenshot(path=shots / "body2d.png")
    pg.click("[data-tab=case]") if pg.locator("[data-tab=case]").count() else pg.click("#side >> text=Case")
    f = pg.get_by_label("Layer 2 length"); f.fill("0.05"); f.press("Tab")
    assert state()["layers"][1]["h"] == 0.05
    pg.screenshot(path=shots / "bodycase.png")
    pg.click("#bUndo")
    pg.click("text=3D view"); pg.uncheck("#o3walls"); pg.screenshot(path=shots / "body3d.png"); pg.check("#o3walls"); pg.click("text=2D edit")
    pg.click("#bTools"); pg.click("[data-tab=files]"); pg.click("#bTClose")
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
    pg.set_viewport_size({"width": 1280, "height": 780})
    for t in ["bounds", "mesh", "case", "shape"]:
        pg.click(f"[data-side={t}]"); assert pg.locator("#side .card").count() >= 1
    assert not errs, errs
    print("UI test passed")
    b.close()
