# F-4017 p.7 MTF / Spectral Sensitivity extraction v2
# 方針: グリッド線とテキストを幾何的に除去し、細いクラスタだけを
# 連続性トラッキングで辿る（前サンプルに最も近いクラスタを選ぶ）。
from PIL import Image
import numpy as np, json

im = Image.open('/tmp/f4017/p7_600-7.png').convert('L')
dark = np.array(im) < 160

def blank(d, x0, x1, y0, y1):
    d[y0:y1, x0:x1] = False

def column_clusters(reg, cx, max_thick=16):
    """1列の暗画素クラスタ [(中心y, 厚さ)] を返す"""
    col = reg[:, cx]
    idx = np.where(col)[0]
    if len(idx) == 0: return []
    out = []
    s = idx[0]; p = idx[0]
    for v in idx[1:]:
        if v - p > 3:
            out.append(((s+p)/2, p-s+1)); s = v
        p = v
    out.append(((s+p)/2, p-s+1))
    return [(c, t) for c, t in out if t <= max_thick]

def track(reg, seed_cx, seed_y, step_cx, n_steps, max_jump):
    """seed から左右へ、予測 y に最も近いクラスタを辿る。{cx: y} を返す"""
    result = {seed_cx: seed_y}
    for direction in (+1, -1):
        prev_y = seed_y
        prev_cx = seed_cx
        for i in range(1, n_steps+1):
            cx = seed_cx + direction*step_cx*i
            if cx < 8 or cx >= reg.shape[1]-8: break
            best = None
            for dcx in range(cx-6, cx+7):
                for (cy, _t) in column_clusters(reg, dcx):
                    if abs(cy - prev_y) <= max_jump:
                        if best is None or abs(cy-prev_y) < abs(best[1]-prev_y):
                            best = (dcx, cy)
            if best is None: break
            result[best[0]] = best[1]
            prev_y = best[1]; prev_cx = best[0]
    return result

# ================= MTF =================
mx0, mx1, my0, my1 = 706, 2397, 632, 1906
reg = dark[my0:my1, mx0:mx1].copy()
# 水平グリッド線（検出済みの行）を消す
for gy in [632, 793, 880, 961, 1083, 1181, 1350, 1434, 1520, 1906]:
    blank(reg, 0, reg.shape[1], gy-my0-2, gy-my0+3)
# 垂直グリッド線（対数目盛 1..600 の主・副目盛）を消す
xa, xb = 609.46, 702.71   # px = xa*log10(f)+xb（前段フィット）
for base in [1, 10, 100]:
    for m in range(1, 10):
        gx = int(round(xa*np.log10(base*m)+xb)) - mx0
        blank(reg, gx-2, gx+3, 0, reg.shape[0])
for f in [200, 300, 400, 500, 600]:
    gx = int(round(xa*np.log10(f)+xb)) - mx0
    blank(reg, gx-2, gx+3, 0, reg.shape[0])
# テキストブロック（Process/Densitometry 表記、フレーム内左下）をマスク
blank(reg, 60, 1250, 940, 1180)
# フレーム縁を内側へ
reg[:6, :] = False; reg[-6:, :] = False; reg[:, :6] = False; reg[:, -6:] = False

ya, yb = -555.18, 1905.03  # px = ya*log10(r)+yb
seed_cx = int(round(xa*np.log10(10)+xb)) - mx0
expect_y = ya*np.log10(103)+yb-my0
seed_y = None
for dcx in range(0, 40):
    for cand_cx in (seed_cx+dcx, seed_cx-dcx):
        cs = column_clusters(reg, cand_cx)
        cs = [c for c in cs if abs(c[0]-expect_y) < 40]
        if cs:
            seed_cx = cand_cx
            seed_y = min(cs, key=lambda c: abs(c[0]-expect_y))[0]
            break
    if seed_y is not None: break
print("MTF seed:", seed_cx, seed_y)
assert seed_y is not None
tracked = track(reg, seed_cx, seed_y, step_cx=8, n_steps=220, max_jump=26)
mtf = {}
for f in [2.5,3,4,5,6,8,10,15,20,25,30,35,40,45,50,55,60,65,68,70]:
    cx = int(round(xa*np.log10(f)+xb)) - mx0
    near = [(abs(k-cx), v) for k, v in tracked.items() if abs(k-cx) <= 10]
    if near:
        y = min(near)[1] + my0
        mtf[f] = round(float(10**((y-yb)/ya)), 1)
print("MTF:", mtf)

# ================= Spectral =================
sx0, sx1, sy0, sy1 = 724, 2398, 2430, 3691
reg2 = dark[sy0:sy1, sx0:sx1].copy()
sa, sb = 3.3471, -112.70   # px = sa*nm+sb
ta, tb = -315.20, 3690.60  # px = ta*sens+tb
for gy in [2430, 2745, 3060, 3375, 3691]:
    blank(reg2, 0, reg2.shape[1], gy-sy0-2, gy-sy0+3)
for nm in range(250, 751, 50):
    gx = int(round(sa*nm+sb)) - sx0
    blank(reg2, gx-2, gx+3, 0, reg2.shape[0])
# 600nm の太線
gx = int(round(sa*600+sb)) - sx0
blank(reg2, gx-4, gx+5, 0, reg2.shape[0])
# テキスト（Effective Exposure / Densitometry、フレーム内左上）をマスク
blank(reg2, 40, 800, 55, 210)
# 凡例ボックスをマスク
blank(reg2, 55, 790, sy1-345-sy0, sy1-25-sy0)
reg2[:6, :] = False; reg2[-6:, :] = False; reg2[:, :6] = False; reg2[:, -6:] = False

seed_cx = int(round(sa*520+sb)) - sx0
sc = []
for dcx in range(0, 30):
    for cand_cx in (seed_cx+dcx, seed_cx-dcx):
        sc = column_clusters(reg2, cand_cx)
        if len(sc) >= 2:
            seed_cx = cand_cx
            break
    if len(sc) >= 2: break
print("SPEC seed clusters near 520nm:", sc, "at cx", seed_cx)
# 上（y小）= 実線 D=1.0、下 = 破線 D=0.3
sc_sorted = sorted(sc)
solid_seed_y, dashed_seed_y = sc_sorted[0][0], sc_sorted[-1][0]
step = int(round(sa*10))  # 10nm 刻み
solid_tr = track(reg2, seed_cx, solid_seed_y, step_cx=step, n_steps=40, max_jump=30)
dashed_tr = track(reg2, seed_cx, dashed_seed_y, step_cx=step, n_steps=40, max_jump=30)

def tr_at(tr, nm):
    cx = int(round(sa*nm+sb)) - sx0
    near = [(abs(k-cx), v) for k, v in tr.items() if abs(k-cx) <= 12]
    if not near: return None
    y = min(near)[1] + sy0
    return round(float((y-tb)/ta), 3)

spec = {}
for nm in range(300, 671, 10):
    s = tr_at(solid_tr, nm)
    d = tr_at(dashed_tr, nm)
    if s is not None or d is not None:
        spec[nm] = (s, d)
print("SPEC (nm: solid, dashed):")
for nm, v in spec.items(): print(f"  {nm}: {v}")

json.dump({"mtf": mtf, "spec": {str(k): v for k, v in spec.items()}},
          open('/tmp/f4017/p7_extracted.json', 'w'), indent=1)
