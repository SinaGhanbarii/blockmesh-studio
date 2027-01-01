# User guide

Open `dist/blockmesh-studio.html` in a browser. The start screen offers a blank drawing, a saved project or an example.

![Start screen](img/start.png)

## Worked example: lid-driven cavity at Re = 100

### 1. Draw
1. Choose **Blank drawing** and set **Snap** to `0.1`.
2. Choose **Rectangle** and drag from (0, 0) to (1, 1).

### 2. Name the boundaries
1. Click the top edge. In the **Shape** tab, set **Patch** to *New patch*.
2. In the **Boundaries** tab, rename it `movingWall`, type `wall`.
3. Click the bottom edge, then Shift-click the left and right edges. Give them one new patch and rename it `fixedWalls`.

The front and back are written for you as `frontAndBack`, type `empty`.

### 3. Set the cells
Click the bottom edge, set **Cells** to `30` and press **Fine at both ends**. Repeat for the left edge.

### 4. Export
Press **Show blockMeshDict**, then **Download**. Save your project too: the `.json` file is the source, and the dictionary is not read back.

### 5. Solve (openfoam.com releases)
```
cp -r $FOAM_TUTORIALS/incompressible/icoFoam/cavity/cavity myCavity
cp /path/to/blockMeshDict myCavity/system/
cd myCavity
foamDictionary system/controlDict -entry endTime -set 15
foamDictionary system/controlDict -entry writeInterval -set 1000
blockMesh && checkMesh && icoFoam
paraFoam
```
The tutorial uses `nu = 0.01`, so a 1 m cavity with a 1 m/s lid gives Re = 100. If the Courant number goes much above 1, reduce `deltaT`.

## Moving and editing shapes
Press **Help** in the app for the shortcuts. In short: drag a shape to move it, drag a square handle to resize, and right-click for copy, group, rotate, mirror and patches.

## Before you trust a result
Run `checkMesh`, check `yPlus` for turbulent cases, and compare at least three mesh sizes (**Tools & case files**, *Grid study & GCI*).
