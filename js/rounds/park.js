// Round 3's board, in world units: Ivy's phone shows x 0..360, AJ's 360..720.
// The art is rendered from this same data, so walls on screen match walls in
// the physics. Bands are closed off so the only route is:
// Ivy top -> (gap A) -> AJ top -> AJ right side -> AJ middle -> (gap B) ->
// Ivy middle -> Ivy left side -> Ivy bottom -> (gap C) -> AJ bottom -> hole.
// The letters sit along that route in reading order. Place names come from the vault by id.
export const PARK = {
  W: 720, H: 640, ball: 11,
  start: { x: 84, y: 168 },
  walls: [
    // Ivy's frame
    [0, 0, 12, 640], [0, 0, 360, 12], [0, 628, 360, 640],
    // AJ's frame
    [708, 0, 720, 640], [360, 0, 720, 12], [360, 628, 720, 640],
    // the shared edge, with gaps A (y 28..110), B (282..358), C (552..628)
    [354, 0, 366, 28], [354, 110, 366, 282], [354, 358, 366, 552],
    // band walls
    [0, 214, 360, 226],          // Ivy: top band closed below
    [86, 434, 360, 446],         // Ivy: middle to bottom only at the far left
    [360, 214, 636, 226],        // AJ: top band opens down on the far right
    [360, 434, 720, 446],        // AJ: middle band closed below
    // twists
    [226, 12, 238, 138],         // Ivy top: go under this
    [536, 72, 548, 214],         // AJ top: go over this
    [252, 520, 264, 628],        // Ivy bottom: go over this
  ],
  // solid landmarks (also walls)
  blocks: [
    { id: 'p1', x0: 24, y0: 22, x1: 132, y1: 104 },
    { id: 'p3', x0: 116, y0: 452, x1: 196, y1: 526 },   // (both grown 2026-12-02 so the buildings have room to be buildings;
    { id: 'p4', x0: 566, y0: 238, x1: 640, y1: 296 },   //  neither is on the route)
  ],
  // ponds: ellipses that send the ball back to the last lamp
  ponds: [
    { id: 'p2', x: 176, y: 330, rx: 64, ry: 36 },
    { id: 'lake', x: 528, y: 334, rx: 72, ry: 40 },
    { id: 'w1', x: 90, y: 590, rx: 24, ry: 20 },
    { id: 'w2', x: 572, y: 596, rx: 24, ry: 20 },
  ],
  // lamps (checkpoints), in route order
  lamps: [
    { x: 84, y: 168 }, { x: 404, y: 70 }, { x: 676, y: 256 },
    { x: 318, y: 320 }, { x: 44, y: 476 }, { x: 404, y: 592 },
  ],
  // letters of the word, in route order (the word itself comes from the vault)
  letters: [
    { x: 166, y: 176 }, { x: 300, y: 64 },
    { x: 468, y: 168 }, { x: 676, y: 160 },
    { x: 430, y: 398 },
    { x: 262, y: 396 }, { x: 58, y: 266 },
    { x: 214, y: 600 },
    { x: 498, y: 480 },
  ],
  // the last hole, in a pocket behind a gate that opens when every letter is in
  hole: { x: 664, y: 584, r: 15 },
  gate: [616, 520, 628, 628],
  pocket: [[616, 508, 708, 520]],
  // where each place name sits (signposts)
  signs: [
    { id: 'p1', x: 78, y: 120 },
    { id: 'p2', x: 176, y: 380 },
    { id: 'p3', x: 156, y: 542 },
    { id: 'p4', x: 603, y: 312 },
    { id: 'p5', x: 662, y: 540 },
  ],
};

// Which phone a point belongs to.
export const half = x => (x < 360 ? 'ivy' : 'aj');
