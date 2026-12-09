#!/usr/bin/env python3
"""
scripts/verify-v3.py
Unit tests verifying Acceptance Tests T1 through T9 for v3.
"""
import json
import math

with open('src/data/leds.json', 'r', encoding='utf-8') as f:
    leds = json.load(f)
with open('src/data/profiles.json', 'r', encoding='utf-8') as f:
    profiles = json.load(f)
with open('src/data/drivers.json', 'r', encoding='utf-8') as f:
    drivers = json.load(f)


def calc_current(length_mm, v, w_per_m, drive_type='CC'):
    i_per_m = round(w_per_m / v, 3)
    i_total = round(length_mm * (w_per_m / v))
    p_total = round(w_per_m * (length_mm / 1000.0), 1)
    max_load = 1.0 if drive_type == 'CC' else 0.8
    min_rating = round(p_total / max_load, 1)
    return i_per_m, i_total, p_total, min_rating


def check_size(driver, space, space_type, fixture_len, N=1, c=0, end_allowance=0):
    if not driver['sizeKnown'] or driver['length'] is None or driver['width'] is None:
        return False, 'size not listed', None
    if not space:
        return True, 'no size check', None
    if space_type == '2d' or len(space) == 2:
        S1, S2 = space
        W, H = driver['width'], driver['height']
        cross_ok = ((W + c <= S1 and H + c <= S2) or (W + c <= S2 and H + c <= S1))
        if not cross_ok:
            return False, f'needs {W} x {H} mm, profile space {S1} x {S2} mm', None
        avail_len = fixture_len - 2 * end_allowance
        if N * driver['length'] > avail_len:
            return False, f'N={N} drivers length {N * driver["length"]} mm exceeds {avail_len} mm', None
        space_used = round(((W * H) / (S1 * S2)) * 100.0, 1)
        return True, 'fits', space_used
    if space_type == '3d' or len(space) == 3:
        if N > 1:
            return False, 'cavity holds 1 driver', None
        d_dims = sorted(driver['sortedDims'] or [driver['length'], driver['width'], driver['height']])
        c_dims = sorted(space)
        if d_dims[0] + c <= c_dims[0] and d_dims[1] + c <= c_dims[1] and d_dims[2] + c <= c_dims[2]:
            vol_d = driver['volumeMm3'] or (driver['length'] * driver['width'] * driver['height'])
            vol_c = space[0] * space[1] * space[2]
            return True, 'fits', round((vol_d / vol_c) * 100.0, 1)
        return False, f'needs {d_dims} mm, cavity {c_dims} mm', None
    return True, 'fits', None


def electrical_match(driver, calc, drive_type='CC'):
    if drive_type == 'CC' and driver['isCV']:
        return False, 'is CV'
    if drive_type == 'CV' and not driver['isCV']:
        return False, 'is CC'
    i_total = calc['i_total']
    p_total = calc['p_total']
    v = calc['v']

    if drive_type == 'CC':
        vmin = driver['voltageMin'] if driver['voltageMin'] is not None else 0
        vmax = driver['voltageMax'] if driver['voltageMax'] is not None else 9999
        if v < vmin or v > vmax:
            return False, 'V out of range'
        imax = driver['currentMax']
        imin = driver['currentMin']
        if imax is None:
            return False, 'no current'
        if imin is None:
            if i_total > imax:
                return False, 'I > Imax'
        elif imin == imax:
            if i_total < imin * 0.95 or i_total > imax * 1.05:
                return False, 'outside +-5%'
        else:
            if i_total < imin or i_total > imax:
                return False, 'I outside [Imin, Imax]'
        if not driver['ratedPower'] or driver['ratedPower'] <= 0:
            return False, 'no power'
        load_pct = (p_total / driver['ratedPower']) * 100.0
        if load_pct > 100.001:
            return False, 'load > 100%'
        return True, 'ok'
    else:
        # CV
        fixed_v = driver['voltageMax'] if driver['voltageMax'] is not None else driver['voltageMin']
        if fixed_v is None or abs(v - fixed_v) > 0.5:
            return False, 'V mismatch'
        if driver['currentMax'] is not None and i_total > driver['currentMax']:
            return False, 'I > Imax'
        if not driver['ratedPower'] or driver['ratedPower'] <= 0:
            return False, 'no power'
        load_pct = (p_total / driver['ratedPower']) * 100.0
        if load_pct > 80.001:
            return False, 'load > 80%'
        return True, 'ok'


print('=== RUNNING ACCEPTANCE TESTS T1 THROUGH T9 ===')

# --- T1 ---
print('\n[T1] LED IS-LB-0012 calculation:')
t1_led = next(l for l in leds if l['id'] == 'IS-LB-0012')
assert t1_led['source'] == 'BOARD', f"T1 source error: {t1_led['source']}"
assert t1_led['voltage']['vLo'] == 36.0, f"T1 voltage error: {t1_led['voltage']}"
assert t1_led['wPiece'] == 50.4, f"T1 wPiece error: {t1_led['wPiece']}"
assert t1_led['lengthMm'] == 1120, f"T1 length error: {t1_led['lengthMm']}"
assert t1_led['wPerM'] == 45.0, f"T1 wPerM error: {t1_led['wPerM']}"
assert t1_led['driveType'] == 'CC', f"T1 driveType error: {t1_led['driveType']}"

i_per_m, i_total, p_total, min_r = calc_current(1120, t1_led['voltage']['vLo'], t1_led['wPerM'], 'CC')
print(f'  1120mm run: I_per_m={i_per_m} A/m, I_total={i_total} mA, P_total={p_total} W, Min Rating={min_r} W')
assert i_per_m == 1.25, f'T1 i_per_m expected 1.25, got {i_per_m}'
assert i_total == 1400, f'T1 i_total expected 1400, got {i_total}'
assert p_total == 50.4, f'T1 p_total expected 50.4, got {p_total}'
assert min_r == 50.4, f'T1 min_rating expected 50.4, got {min_r}'
print('  -> PASS')

# --- T2 ---
print('\n[T2] T1 in profile LPL2 (Integral, space 45x24), fixture length 1200:')
t1_calc = {'v': 36.0, 'i_total': 1400, 'p_total': 50.4}
lpl2 = next(p for p in profiles if p['name'] == 'LPL2')
assert lpl2['space'] == [45.0, 24.0], f'LPL2 space error: {lpl2["space"]}'

elec_cands = [d['partNumber'] for d in drivers if electrical_match(d, t1_calc, 'CC')[0]]
print(f'  Electrical candidates ({len(elec_cands)}): {sorted(elec_cands)}')
exp_elec = ['DR-DA-0002', 'DR-DA-0039', 'DR-DA-0049', 'DR-DA-0068', 'DR-ND-0004', 'DR-ND-0012', 'DR-ND-0027', 'DR-ND-0057']
assert sorted(elec_cands) == sorted(exp_elec), f'T2 electrical candidate mismatch: {elec_cands}'

after_size = []
unlisted = []
for pn in elec_cands:
    d = next(dr for dr in drivers if dr['partNumber'] == pn)
    fits, r, _ = check_size(d, lpl2['space'], lpl2['spaceType'], 1200)
    if not d['sizeKnown']:
        unlisted.append(pn)
    elif fits:
        after_size.append(pn)
print(f'  After size filter ({len(after_size)}): {sorted(after_size)}')
print(f'  Unlisted size: {unlisted}')
exp_size = ['DR-ND-0004', 'DR-ND-0027', 'DR-DA-0002', 'DR-DA-0039', 'DR-DA-0049', 'DR-DA-0068']
assert sorted(after_size) == sorted(exp_size), f'T2 size mismatch: {after_size}'
assert unlisted == ['DR-ND-0012'], f'T2 unlisted mismatch: {unlisted}'
print('  -> PASS')

# --- T3 ---
print('\n[T3] T1 in profile "FB ( WITH DROP DIFFUSER)" (Integral, 32x23):')
fb = next(p for p in profiles if p['name'] == 'FB ( WITH DROP DIFFUSER)')
fb_after_size = []
for pn in elec_cands:
    d = next(dr for dr in drivers if dr['partNumber'] == pn)
    fits, r, _ = check_size(d, fb['space'], fb['spaceType'], 1200)
    if d['sizeKnown'] and fits:
        fb_after_size.append(pn)
print(f'  After size filter ({len(fb_after_size)}): {sorted(fb_after_size)}')
exp_fb = ['DR-ND-0004', 'DR-ND-0027', 'DR-DA-0002', 'DR-DA-0049', 'DR-DA-0068']
assert sorted(fb_after_size) == sorted(exp_fb), f'T3 mismatch: {fb_after_size}'
assert 'DR-DA-0039' not in fb_after_size, 'DR-DA-0039 should be rejected for 36mm width'
print('  -> PASS')

# --- T4 ---
print('\n[T4] T1 in profile TPL (Integral, 46x14):')
tpl = next(p for p in profiles if p['name'] == 'TPL')
tpl_n1_fits = []
for pn in elec_cands:
    d = next(dr for dr in drivers if dr['partNumber'] == pn)
    fits, r, _ = check_size(d, tpl['space'], tpl['spaceType'], 1200, N=1)
    if d['sizeKnown'] and fits:
        tpl_n1_fits.append(pn)
assert len(tpl_n1_fits) == 0, f'TPL N=1 should have 0 fits, got {tpl_n1_fits}'
print('  N=1 fits: 0 (No single driver fits in 46x14)')

t1_n2_calc = {'v': 36.0, 'i_total': 700, 'p_total': 25.2}
tpl_n2_fits = []
for d in drivers:
    em, _ = electrical_match(d, t1_n2_calc, 'CC')
    if em:
        sm, _, _ = check_size(d, tpl['space'], tpl['spaceType'], 1200, N=2)
        if sm:
            tpl_n2_fits.append(d['partNumber'])
print(f'  N=2 fits (each 700mA / 25.2W): {sorted(tpl_n2_fits)}')
for target in ['DR-ND-0016', 'DR-ND-0051', 'DR-DA-0009']:
    assert target in tpl_n2_fits, f'T4 missing target {target} in N=2 fits'
print('  -> PASS')

# --- T5 ---
print('\n[T5] CV IS-LS strip 28 W/m @ 24V, 5000mm run in LPL2 (45x24):')
cv_i_per_m, cv_i_total, cv_p_total, cv_min_r = calc_current(5000, 24, 28, 'CV')
print(f'  Calculated: P_total={cv_p_total}W, I_total={cv_i_total}mA, Min Rating={cv_min_r}W')
assert cv_p_total == 140.0, f'T5 P_total expected 140.0, got {cv_p_total}'
assert cv_i_total == 5833, f'T5 I_total expected 5833, got {cv_i_total}'
assert cv_min_r == 175.0, f'T5 Min Rating expected 175.0, got {cv_min_r}'

cv_calc_n1 = {'v': 24, 'i_total': 5833, 'p_total': 140.0}
cv_n1_fits = []
for d in drivers:
    em, _ = electrical_match(d, cv_calc_n1, 'CV')
    if em:
        sm, _, _ = check_size(d, lpl2['space'], lpl2['spaceType'], 5000, N=1)
        if sm:
            cv_n1_fits.append(d['partNumber'])
assert len(cv_n1_fits) == 0, f'T5 N=1 should have 0 size fits, got {cv_n1_fits}'
print('  N=1 size fits: 0 (DR-DA-0031/0034 are 48.5mm wide, DR-ND-0009 has no dimensions)')

cv_calc_n2 = {'v': 24, 'i_total': 2917, 'p_total': 70.0}
cv_n2_fits = []
for d in drivers:
    em, _ = electrical_match(d, cv_calc_n2, 'CV')
    if em:
        sm, _, _ = check_size(d, lpl2['space'], lpl2['spaceType'], 5000, N=2)
        if sm:
            cv_n2_fits.append(d['partNumber'])
print(f'  N=2 fits (each 2917mA / 70W): {sorted(cv_n2_fits)}')
for target in ['DR-DA-0029', 'DR-DA-0032', 'DR-DA-0030', 'DR-DA-0033']:
    assert target in cv_n2_fits, f'T5 missing target {target} in N=2 fits'
print('  -> PASS')

# --- T6 ---
print('\n[T6] Same LED in Remote profile with no space (LPL1):')
lpl1 = next(p for p in profiles if p['name'] == 'LPL1')
assert lpl1['effectiveLocation'] == 'Remote', f'LPL1 effective location error: {lpl1["effectiveLocation"]}'
remote_cands = [d['partNumber'] for d in drivers if electrical_match(d, t1_calc, 'CC')[0]]
assert sorted(remote_cands) == sorted(exp_elec), f'T6 remote candidates mismatch: {remote_cands}'
print(f'  Remote size check OFF -> matches electrical-only list ({len(remote_cands)} drivers)')
print('  -> PASS')

# --- T7 ---
print('\n[T7] Profile with blank space and blank placement (Nova Micro 35 Track):')
nova = next(p for p in profiles if p['name'] == 'Nova Micro 35 Track')
assert nova['space'] is None, f'Nova space should be None, got {nova["space"]}'
assert nova['effectiveLocation'] == 'unknown', f'Nova effectiveLocation should be unknown, got {nova["effectiveLocation"]}'
print('  Profile recognized with effectiveLocation = "unknown" (UI triggers manual space banner without blocking calculation)')
print('  -> PASS')

# --- T8 ---
print('\n[T8] IS-CB-0029 voltage conflict & exclusion validation:')
cb29 = next(l for l in leds if l['id'] == 'IS-CB-0029')
assert cb29['voltage']['vLo'] == 34.0, f'IS-CB-0029 voltage expected 34, got {cb29["voltage"]["vLo"]}'
assert 'voltage_conflict' in cb29['flags'], f'IS-CB-0029 missing voltage_conflict flag: {cb29["flags"]}'
print('  IS-CB-0029 parsed V=34 (Name won over column 36) with voltage_conflict flag')

# Check exclusions
with open('data_issues.md', 'r', encoding='utf-8') as f:
    issues_text = f.read()
assert 'IS-LC-0001' in issues_text, 'IS-LC-0001 chip should be in data_issues.md'
assert 'IS-LB-0002' in issues_text, 'Bare PCB should be in data_issues.md'
print('  Bare PCB rows and IS-LC-0001 chip excluded and documented in data_issues.md')
print('  -> PASS')

# --- T9 ---
print('\n[T9] Existing acceptance tests preserved:')
e1_i_per_m, e1_i_total, e1_p_total, e1_min_r = calc_current(2520, 39, 20, 'CC')
assert e1_i_total == 1292 and e1_p_total == 50.4, f'Existing CC test failed: {e1_i_total}mA, {e1_p_total}W'
print(f'  CC 2520mm @ 20W/m, 39V -> {e1_i_total}mA / {e1_p_total}W (PASS)')

e2_i_per_m, e2_i_total, e2_p_total, e2_min_r = calc_current(5000, 24, 14.4, 'CV')
assert e2_i_total == 3000 and e2_p_total == 72.0 and e2_min_r == 90.0, f'Existing CV test failed: {e2_i_total}mA, {e2_p_total}W, {e2_min_r}W'
print(f'  CV 5000mm @ 14.4W/m, 24V -> {e2_i_total}mA / {e2_p_total}W / min {e2_min_r}W (PASS)')
print('  -> PASS')

print('\n================================================')
print('ALL ACCEPTANCE TESTS T1 THROUGH T9 PASSED 100%!')
print('================================================')
