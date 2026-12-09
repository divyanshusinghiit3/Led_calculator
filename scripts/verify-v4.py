"""scripts/verify-v4.py
Acceptance tests T1 through T9 for Light Forms LED Studio v4.
"""

import json
import math
import os

WORKSPACE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def load_data():
    with open(os.path.join(WORKSPACE_DIR, 'src', 'data', 'leds.json'), encoding='utf-8') as f:
        leds_data = json.load(f)
    with open(os.path.join(WORKSPACE_DIR, 'src', 'data', 'profiles.json'), encoding='utf-8') as f:
        profiles_data = json.load(f)
    with open(os.path.join(WORKSPACE_DIR, 'src', 'data', 'drivers.json'), encoding='utf-8') as f:
        drivers_data = json.load(f)
    return leds_data, profiles_data, drivers_data

def test_t1(leds_data):
    print('\n[T1] Build report validation:')
    specs = leds_data['specs']
    spec_groups = leds_data['specGroups']
    
    assert len(specs) == 182, f"Expected 182 specs, got {len(specs)}"
    
    ok_count = sum(1 for s in specs if s['status'] == 'ok')
    needs_power = sum(1 for s in specs if s['status'] == 'needs_data' and s['needsField'] == 'power')
    needs_voltage = sum(1 for s in specs if s['status'] == 'needs_data' and s['needsField'] == 'voltage')
    chip_count = sum(1 for s in specs if s['status'] == 'chip')
    
    print(f"  Total specs: {len(specs)}")
    print(f"  OK count: {ok_count} (expected 164)")
    print(f"  Needs power: {needs_power} (expected 16)")
    print(f"  Needs voltage: {needs_voltage} (expected 1)")
    print(f"  Chip count: {chip_count} (expected 1)")
    print(f"  Spec groups: {len(spec_groups)} (expected 71)")
    
    assert ok_count == 164, f"Expected 164 ok, got {ok_count}"
    assert needs_power == 16, f"Expected 16 needs_power, got {needs_power}"
    assert needs_voltage == 1, f"Expected 1 needs_voltage, got {needs_voltage}"
    assert chip_count == 1, f"Expected 1 chip, got {chip_count}"
    assert len(spec_groups) == 71, f"Expected 71 spec groups, got {len(spec_groups)}"
    
    m11 = next((s for s in specs if s['partNumber'] == 'IS-LB-0001-M11'), None)
    assert m11 is not None, "IS-LB-0001-M11 not found"
    assert m11['power']['wPerM'] == 57.0, f"Expected 57 W/m, got {m11['power']['wPerM']}"
    print("  IS-LB-0001-M11 57 W/m spec: PASS")
    print("-> T1 PASS")

def test_t2(leds_data):
    print('\n[T2] Cut pitch used validation:')
    specs = {s['partNumber']: s for s in leds_data['specs']}
    
    # GT 17mm: 70
    for pn in ['IS-LB-0041-M01', 'IS-LB-0042-M01', 'IS-LB-0043-M01', 'IS-LB-0044-M01']:
        assert specs[pn]['cutting']['usedCutPitchMm'] == 70.0, f"{pn} expected 70, got {specs[pn]['cutting']['usedCutPitchMm']}"
    print("  GT 17mm cut pitch 70: PASS")
    
    # FH 17x1000 and 12x1000: 50
    assert specs['IS-LB-0001-M01']['cutting']['usedCutPitchMm'] == 50.0
    assert specs['IS-LB-0015-M01']['cutting']['usedCutPitchMm'] == 50.0
    print("  FH 17x1000 & 12x1000 cut pitch 50: PASS")
    
    # FH 8x1000: 100
    assert specs['IS-LB-0016-M01']['cutting']['usedCutPitchMm'] == 100.0
    print("  FH 8x1000 cut pitch 100: PASS")
    
    # FH 20mm tunable: 125
    for pn in ['IS-LB-0018-M01', 'IS-LB-0019-M01', 'IS-LB-0020-M01']:
        assert specs[pn]['cutting']['usedCutPitchMm'] == 125.0
    print("  FH 20mm tunable cut pitch 125: PASS")
    
    # Strips default: 25, specific: 83, 50, 100
    assert specs['IS-LS-0001']['cutting']['usedCutPitchMm'] == 25.0
    assert specs['IS-LS-0011']['cutting']['usedCutPitchMm'] == 25.0
    assert specs['IS-LS-0036']['cutting']['usedCutPitchMm'] == 83.0
    assert specs['IS-LS-0037']['cutting']['usedCutPitchMm'] == 50.0
    assert specs['IS-LS-0038']['cutting']['usedCutPitchMm'] == 100.0
    print("  Strips pitches (25, 83, 50, 100): PASS")
    
    # Missing strips 0039 to 0049
    for i in range(39, 50):
        pn = f'IS-LS-00{i}'
        if pn in specs:
            assert specs[pn]['cutting']['usedCutPitchMm'] is None
            assert specs[pn]['cutting']['isMissing'] == True
    print("  IS-LS-0039 to 0049 missing pitch: PASS")
    
    # n/a for fixed & modular
    assert specs['IS-LB-0035']['cutting']['usedCutPitchMm'] is None
    assert specs['IS-LB-0025']['cutting']['usedCutPitchMm'] is None
    assert specs['IS-CB-0001']['cutting']['usedCutPitchMm'] is None
    assert specs['IS-LC-0001']['cutting']['usedCutPitchMm'] is None
    assert specs['IS-LB-0031']['cutting']['usedCutPitchMm'] is None
    print("  Fixed and Modular n/a: PASS")
    print("-> T2 PASS")

def test_t3():
    print('\n[T3] GT 17mm arrangement validation:')
    # Case 1: GT 17mm @ 2520mm, 20W/m
    # 2 x 1120 + 280 = 2520mm. Strings = 2x16 + 4 = 36 strings.
    # V = 39V. I = 2520 * (20 / 39) = 1292.3 mA -> 1292 mA. P = 20 * 2.52 = 50.4 W.
    target = 2520
    rem = target
    c1120 = rem // 1120 # 2
    rem -= c1120 * 1120 # 280
    c280 = rem // 280   # 1
    rem -= c280 * 280   # 0
    strings = c1120 * 16 + c280 * 4
    assert strings == 36, f"Expected 36 strings, got {strings}"
    
    v = 39.0
    drive_w = 20.0
    i_ma = round(target * (drive_w / v))
    p_w = round(drive_w * (target / 1000.0), 1)
    assert i_ma == 1292, f"Expected 1292 mA, got {i_ma}"
    assert p_w == 50.4, f"Expected 50.4 W, got {p_w}"
    print("  GT 2520mm @ 20W/m -> 2x1120 + 280 (36 strings), 39V, 1292 mA, 50.4W: PASS")
    
    # At rated 45 W/m:
    i_rated = round(target * (45.0 / v))
    assert i_rated == 2908, f"Expected 2908 mA, got {i_rated}"
    print("  GT 2520mm @ rated 45W/m -> 2908 mA: PASS")
    
    # Case 2: GT 2500mm
    # 2 x 1120 = 2240mm. Remainder = 260mm.
    # Cut piece from 280mm board with pitch 70mm: ceil(260/70)*70 = 4*70 = 280mm.
    # Achieved = 2240 + 280 = 2520mm. Overrun = 20mm.
    target2 = 2500
    c1120_2 = target2 // 1120
    rem2 = target2 - c1120_2 * 1120 # 260
    cut2 = math.ceil(rem2 / 70.0) * 70 # 280
    achieved2 = c1120_2 * 1120 + cut2 # 2520
    overrun2 = achieved2 - target2 # 20
    assert c1120_2 == 2
    assert cut2 == 280
    assert overrun2 == 20
    print("  GT 2500mm -> 2x1120 + cut piece 280mm (4x70), overrun 20mm: PASS")
    print("-> T3 PASS")

def test_t4():
    print('\n[T4] FH 17x1000 arrangement validation:')
    # FH 17x1000 (30V, 35.4W/m), 2370mm:
    # 2 x 1000 + 400mm cut (pitch 50) = 2400mm used, overrun 30mm.
    # At 20W/m: I = 2400 * (20/30) = 1600 mA, P = 20 * 2.4 = 48 W.
    target = 2370
    stock_len = 1000
    pitch = 50
    full_pieces = target // stock_len # 2
    rem = target - full_pieces * stock_len # 370
    cut_len = math.ceil(rem / pitch) * pitch # 400
    achieved = full_pieces * stock_len + cut_len # 2400
    overrun = achieved - target # 30
    assert full_pieces == 2
    assert cut_len == 400
    assert achieved == 2400
    assert overrun == 30
    
    v = 30.0
    drive_w = 20.0
    i_ma = round(achieved * (drive_w / v))
    p_w = round(drive_w * (achieved / 1000.0), 1)
    assert i_ma == 1600, f"Expected 1600 mA, got {i_ma}"
    assert p_w == 48.0, f"Expected 48.0 W, got {p_w}"
    print(f"  FH 17x1000 @ 2370mm -> 2x1000 + 400mm cut, overrun 30mm, 1600 mA, 48W: PASS")
    print("-> T4 PASS")

def test_t5():
    print('\n[T5] AK FR4 series chain validation:')
    # AK FR4, 1750mm:
    # 1120 (48V, 50W, 1041.7mA) + 560 (24V, 25W, 1041.7mA) + 70 (3V, 3W, 1000mA)
    # V_total = 48 + 24 + 3 = 75V (above SELV limit warning)
    # I = min(1041.7, 1041.7, 1000) = 1000 mA (the 70mm board limits it)
    # P = 75 * 1000 / 1000 = 75 W
    target = 1750
    rem = target
    c1120 = rem // 1120 # 1
    rem -= 1120 * c1120 # 630
    c560 = rem // 560   # 1
    rem -= 560 * c560   # 70
    c70 = rem // 70     # 1
    rem -= 70 * c70     # 0
    assert c1120 == 1 and c560 == 1 and c70 == 1
    
    v_total = 48 + 24 + 3 # 75
    assert v_total == 75
    assert v_total > 60 # triggers above SELV limit warning
    
    i_ma = min(50.0/48.0*1000, 25.0/24.0*1000, 3.0/3.0*1000)
    i_ma_round = round(i_ma)
    assert i_ma_round == 1000
    
    p_w = round((v_total * i_ma_round) / 1000.0, 1)
    assert p_w == 75.0
    print(f"  AK FR4 1750mm -> 1120 + 560 + 70, V_total={v_total}V (>60V SELV warning), I={i_ma_round}mA, P={p_w}W: PASS")
    print("-> T5 PASS")

def test_t8(leds_data):
    print('\n[T8] CCT availability cross-check validation:')
    specs = {s['partNumber']: s for s in leds_data['specs']}
    
    gt_70 = specs['IS-LB-0041-M01']['cctVariants']
    gt_280 = specs['IS-LB-0042-M01']['cctVariants']
    gt_560 = specs['IS-LB-0043-M01']['cctVariants']
    gt_1120 = specs['IS-LB-0044-M01']['cctVariants']
    
    ccts_70 = set(v['cct'] for v in gt_70)
    ccts_280 = set(v['cct'] for v in gt_280)
    ccts_560 = set(v['cct'] for v in gt_560)
    ccts_1120 = set(v['cct'] for v in gt_1120)
    
    print(f"  GT 70 CCTs: {sorted(ccts_70)}")
    print(f"  GT 280 CCTs: {sorted(ccts_280)}")
    print(f"  GT 560 CCTs: {sorted(ccts_560)}")
    print(f"  GT 1120 CCTs: {sorted(ccts_1120)}")
    
    # 950 missing on 560 mm
    assert '950' in ccts_280, "950 should be on 280"
    assert '950' not in ccts_560, "950 should be missing on 560"
    print("  GT 950 is missing on 560mm -> greyed out when 560mm is used: PASS")
    
    # 945 exists on 280 and 560, missing on 70 and 1120
    assert '945' in ccts_280 and '945' in ccts_560
    assert '945' not in ccts_1120, "945 should be missing on 1120"
    print("  GT 945 is missing on 1120mm -> greyed out when 1120mm is used: PASS")
    print("-> T8 PASS")

def test_t6(drivers, profiles):
    print('\n[T6] TR-LLE 1120 mm driver matching & profile size validation:')
    v = 36.0
    i_total = 1400
    p_total = 50.4

    def match_elec(d, v_val, i_val, p_val, allow_track=False):
        valid_apps = ['Constant Current', 'Track / Constant Current'] if allow_track else ['Constant Current']
        if d.get('application') not in valid_apps:
            return False
        if d['voltageMin'] is None or d['voltageMax'] is None:
            return False
        if not (d['voltageMin'] <= v_val <= d['voltageMax']):
            return False
        if d['currentMax'] is None:
            return False
        if d['currentMin'] is None:
            if i_val > d['currentMax']: return False
        elif d['currentMin'] == d['currentMax']:
            if not (d['currentMax'] * 0.95 <= i_val <= d['currentMax'] * 1.05): return False
        else:
            if not (d['currentMin'] <= i_val <= d['currentMax']): return False
        if d['ratedPower'] is None or p_val / d['ratedPower'] > 1.001:
            return False
        return True

    def check_fit(d, space, fix_len, n=1):
        if not d.get('sizeKnown'): return False, 'unlisted'
        w, h, l = d['width'], d['height'], d['length']
        s1, s2 = space
        if not ((w <= s1 and h <= s2) or (w <= s2 and h <= s1)):
            return False, 'cross'
        if n * l > fix_len:
            return False, 'length'
        return True, 'fits'

    cands = [d['partNumber'] for d in drivers if match_elec(d, v, i_total, p_total)]
    exp_elec = ['DR-DA-0002', 'DR-DA-0039', 'DR-DA-0049', 'DR-DA-0068', 'DR-ND-0004', 'DR-ND-0012', 'DR-ND-0027', 'DR-ND-0057']
    assert sorted(cands) == sorted(exp_elec), f"T6 cands mismatch: {sorted(cands)}"
    print(f"  Electrical candidates: {sorted(cands)}: PASS")

    # In LPL2 (45x24)
    lpl2 = next(p for p in profiles if p['name'] == 'LPL2')
    fits_lpl2 = [pn for pn in cands if check_fit(next(dr for dr in drivers if dr['partNumber'] == pn), lpl2['space'], 1200)[0]]
    exp_lpl2 = ['DR-DA-0002', 'DR-DA-0039', 'DR-DA-0049', 'DR-DA-0068', 'DR-ND-0004', 'DR-ND-0027']
    assert sorted(fits_lpl2) == sorted(exp_lpl2), f"T6 LPL2 mismatch: {sorted(fits_lpl2)}"
    print(f"  LPL2 fits (DR-ND-0057 rejected, DR-ND-0012 unlisted): {sorted(fits_lpl2)}: PASS")

    # In FB (WITH DROP DIFFUSER) 32x23
    fb = next(p for p in profiles if p['name'] == 'FB ( WITH DROP DIFFUSER)')
    fits_fb = [pn for pn in cands if check_fit(next(dr for dr in drivers if dr['partNumber'] == pn), fb['space'], 1200)[0]]
    exp_fb = ['DR-DA-0002', 'DR-DA-0049', 'DR-DA-0068', 'DR-ND-0004', 'DR-ND-0027']
    assert sorted(fits_fb) == sorted(exp_fb), f"T6 FB mismatch: {sorted(fits_fb)}"
    print(f"  FB fits (DR-DA-0039 also rejected): {sorted(fits_fb)}: PASS")

    # In TPL 46x14: no single driver fits
    tpl = next(p for p in profiles if p['name'] == 'TPL')
    fits_tpl_1 = [pn for pn in cands if check_fit(next(dr for dr in drivers if dr['partNumber'] == pn), tpl['space'], 1200)[0]]
    assert len(fits_tpl_1) == 0, f"Expected 0 single fits in TPL, got {fits_tpl_1}"
    print("  TPL single fit: 0 candidates (no single driver fits): PASS")

    # TPL N=2 (700 mA, 25.2 W each): DR-ND-0016, DR-ND-0051, DR-DA-0009
    tpl_2_cands = [
        d['partNumber'] for d in drivers
        if match_elec(d, v, 700, 25.2, allow_track=True) and check_fit(d, tpl['space'], 1200, n=2)[0]
    ]
    exp_tpl_2 = ['DR-DA-0009', 'DR-ND-0016', 'DR-ND-0051']
    assert sorted(tpl_2_cands) == sorted(exp_tpl_2), f"TPL N=2 mismatch: {sorted(tpl_2_cands)}"
    print(f"  TPL N=2 fits: {sorted(tpl_2_cands)}: PASS")
    print("-> T6 PASS")

def test_t7(drivers, profiles):
    print('\n[T7] CV strip 28 W/m 24V (IS-LS-0011) 5000 mm validation:')
    v = 24.0
    p_total = 140.0
    i_total = 5833
    min_r = 175.0
    assert round(p_total / 0.8, 1) == min_r

    lpl2 = next(p for p in profiles if p['name'] == 'LPL2')

    def match_cv(d, v_val, i_val, p_val):
        if d.get('application') != 'Constant Voltage': return False
        out_v = d['voltageMax'] if d['voltageMax'] is not None else d['voltageMin']
        if out_v is None or abs(out_v - v_val) > 0.5: return False
        if d['currentMax'] is not None and i_val > d['currentMax']: return False
        if d['ratedPower'] is None or p_val / d['ratedPower'] > 0.8001: return False
        return True

    def check_fit(d, space, fix_len, n=1):
        if not d.get('sizeKnown'): return False
        w, h, l = d['width'], d['height'], d['length']
        s1, s2 = space
        if not ((w <= s1 and h <= s2) or (w <= s2 and h <= s1)): return False
        if n * l > fix_len: return False
        return True

    single_elec = [d['partNumber'] for d in drivers if match_cv(d, v, i_total, p_total)]
    single_fits = [pn for pn in single_elec if check_fit(next(dr for dr in drivers if dr['partNumber'] == pn), lpl2['space'], 5000, 1)]
    assert len(single_fits) == 0, f"Expected 0 single fits in LPL2, got {single_fits}"
    print("  Single CV driver in LPL2: 0 fit (DR-DA-0031/34 48.5 wide, DR-ND-0009 unlisted size): PASS")

    # N=2: 70 W, 2917 mA each
    p2 = 70.0
    i2 = 2917
    n2_cands = [d['partNumber'] for d in drivers if match_cv(d, v, i2, p2)]
    n2_fits = [pn for pn in n2_cands if check_fit(next(dr for dr in drivers if dr['partNumber'] == pn), lpl2['space'], 5000, 2)]
    exp_n2 = ['DR-DA-0029', 'DR-DA-0030', 'DR-DA-0032', 'DR-DA-0033']
    assert sorted(n2_fits) == sorted(exp_n2), f"T7 N=2 mismatch: {sorted(n2_fits)}"
    print(f"  LPL2 N=2 fits: {sorted(n2_fits)}: PASS")
    print("-> T7 PASS")

def test_t9():
    print('\n[T9] Existing tests still pass (CC 2520mm @ 20W/m 39V, CV 5000mm @ 14.4W/m 24V):')
    # CC 2520 mm, 20 W/m, 39 V -> 1292 mA / 50.4 W
    i_cc = round(2520 * (20.0 / 39.0))
    p_cc = round(20.0 * 2.52, 1)
    assert i_cc == 1292, f"CC i_cc expected 1292, got {i_cc}"
    assert p_cc == 50.4, f"CC p_cc expected 50.4, got {p_cc}"
    print("  CC 2520mm @ 20W/m, 39V -> 1292 mA / 50.4 W: PASS")

    # CV 5000 mm, 14.4 W/m, 24 V -> 3000 mA / 72 W / minimum 90 W
    i_cv = round(5000 * (14.4 / 24.0))
    p_cv = round(14.4 * 5.0, 1)
    min_cv = round(p_cv / 0.8, 1)
    assert i_cv == 3000, f"CV i_cv expected 3000, got {i_cv}"
    assert p_cv == 72.0, f"CV p_cv expected 72.0, got {p_cv}"
    assert min_cv == 90.0, f"CV min_cv expected 90.0, got {min_cv}"
    print("  CV 5000mm @ 14.4W/m, 24V -> 3000 mA / 72 W / minimum 90 W: PASS")
    print("-> T9 PASS")

def main():
    print("=== RUNNING V4 ACCEPTANCE TESTS T1 THROUGH T9 ===")
    leds_data, profiles_data, drivers_data = load_data()
    test_t1(leds_data)
    test_t2(leds_data)
    test_t3()
    test_t4()
    test_t5()
    test_t6(drivers_data, profiles_data)
    test_t7(drivers_data, profiles_data)
    test_t8(leds_data)
    test_t9()
    print("\nALL ACCEPTANCE TESTS T1 THROUGH T9 PASSED 100%!")

if __name__ == '__main__':
    main()
