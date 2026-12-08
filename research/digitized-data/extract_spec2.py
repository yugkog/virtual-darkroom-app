# F-4017 p.7 Spectral Sensitivity extraction v3
# 名目列（キャリブレーション式）±9px の細クラスタから、外挿予測に最も近いものを選ぶ
from PIL import Image
import numpy as np, json

im = Image.open('/tmp/f4017/p7_600-7.png').convert('L')
dark = np.array(im) < 160
sx0, sy0 = 724, 2430
sa, sb = 3.3471, -112.70
ta, tb = -315.20, 3690.60
reg = dark[sy0:3691, sx0:2398].copy()

def blank(d, x0, x1, y0, y1): d[y0:y1, x0:x1] = False
for gy in [2430, 2745, 3060, 3375, 3691]:
    blank(reg, 0, reg.shape[1], gy-sy0-2, gy-sy0+3)
for nm in range(250, 751, 50):
    gx = int(round(sa*nm+sb)) - sx0
    blank(reg, gx-2, gx+3, 0, reg.shape[0])
gx = int(round(sa*600+sb)) - sx0
blank(reg, gx-4, gx+5, 0, reg.shape[0])
blank(reg, 40, 800, 55, 210)                       # テキスト
blank(reg, 55, 790, 3691-345-sy0, 3691-25-sy0)     # 凡例
reg[:6, :] = False; reg[-6:, :] = False; reg[:, :6] = False; reg[:, -6:] = False

def clusters_at(nm, max_thick=30):
    cx = int(round(sa*nm+sb)) - sx0
    found = {}
    for dcx in range(cx-9, cx+10):
        col = reg[:, dcx]
        idx = np.where(col)[0]
        if len(idx) == 0: continue
        s = idx[0]; p = idx[0]
        for v in idx[1:]:
            if v - p > 3:
                if p-s+1 <= max_thick: found[round((s+p)/2)] = True
                s = v
            p = v
        if p-s+1 <= max_thick: found[round((s+p)/2)] = True
    return sorted(found)

def walk(seed_nm, seed_y, direction, nm_end):
    """seed から direction 方向へ10nm刻みで辿る。{nm: y_px_abs}"""
    out = {seed_nm: seed_y}
    hist = [seed_y]  # 相対y
    nm = seed_nm
    gap = 0
    while nm != nm_end:
        nm += direction*10
        if nm < 250 or nm > 750: break
        pred = hist[-1] + (hist[-1]-hist[-2] if len(hist) >= 2 else 0)
        slope = abs(hist[-1]-hist[-2]) if len(hist) >= 2 else 0
        tol = max(36, 2.2*slope + 24) * (1.5 if gap else 1.0)
        cands = [y for y in clusters_at(nm) if abs(y - pred) <= tol]
        if not cands:
            gap += 1
            if gap >= 2: break
            continue
        gap = 0
        y = min(cands, key=lambda y: abs(y-pred))
        out[nm] = y + sy0
        hist.append(y)
    return out

# seed: 520nm 付近の2クラスタ
seed = None
for nm in (510, 520, 500, 530, 490, 540):
    cs = clusters_at(nm)
    if len(cs) >= 2:
        seed = (nm, cs[0], cs[-1])
        break
print("seed:", seed)
seed_nm, solid_seed, dashed_seed = seed
solid = {**walk(seed_nm, dashed_seed, -1, 290), **walk(seed_nm, solid_seed, -1, 290)}
# ↑ 変数取り違え防止のため下で正しく組み直す
solid = {}
solid.update(walk(seed_nm, solid_seed, -1, 295))
solid.update(walk(seed_nm, solid_seed, +1, 665))
dashed = {}
dashed.update(walk(seed_nm, dashed_seed, -1, 295))
dashed.update(walk(seed_nm, dashed_seed, +1, 665))

def to_sens(y_abs): return round(float((y_abs - tb)/ta), 3)
# seed 行は相対 y で保持されているため、直接クラスタから取り直す
seed_cs = clusters_at(seed_nm)
solid[seed_nm] = seed_cs[0] + sy0
dashed[seed_nm] = seed_cs[-1] + sy0
spec = {}
for nm in range(300, 631, 10):
    s = to_sens(solid[nm]) if nm in solid else None
    d = to_sens(dashed[nm]) if nm in dashed else None
    if s is not None or d is not None:
        spec[nm] = (s, d)
print("SPEC (nm: solid D=1.0, dashed D=0.3):")
for nm, v in spec.items(): print(f"  {nm}: {v}")
json.dump({str(k): v for k, v in spec.items()}, open('/tmp/f4017/spec_extracted.json', 'w'), indent=1)
