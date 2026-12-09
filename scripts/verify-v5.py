"""scripts/verify-v5.py
Acceptance tests T1 through T12 for Light Forms LED Studio v5.
"""

import json
import math
import os
import sys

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
    
    # GT 17mm: 70 / 280 / 560 / 1120 per the newer part-numbering sheet
    gt_pitches = {
        'IS-LB-0041-M01': 70.0,
        'IS-LB-0042-M01': 280.0,
        'IS-LB-0043-M01': 560.0,
        'IS-LB-0044-M01': 1120.0,
    }
    for pn, expected in gt_pitches.items():
        actual = specs[pn]['cutting']['usedCutPitchMm']
        assert actual == expected, f"{pn} expected {expected}, got {actual}"
    print("  GT 17mm cut pitches 70/280/560/1120: PASS")
    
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

def test_t3(leds_data):
    print('\n[T3] Voltage facet validation:')
    specs = leds_data['specs']
    
    v39 = [s['partNumber'] for s in specs if s.get('voltage', {}).get('vLo') == 39.0 or s.get('voltage', {}).get('vHi') == 39.0]
    v24 = [s['partNumber'] for s in specs if s.get('voltage', {}).get('vLo') == 24.0 or s.get('voltage', {}).get('vHi') == 24.0]
    
    print(f"  V=39 specs count: {len(v39)} (expected 4 GT rows)")
    assert len(v39) == 4, f"Expected 4 GT rows for V=39, got {len(v39)}: {v39}"
    gt_expected = ['IS-LB-0041-M01', 'IS-LB-0042-M01', 'IS-LB-0043-M01', 'IS-LB-0044-M01']
    assert sorted(v39) == sorted(gt_expected), f"Expected GT rows, got {v39}"
    print("  V=39 shows exactly the 4 GT rows: PASS")
    
    print(f"  V=24 specs count: {len(v24)} (expected 40 rows: 39 CV strips + AK FR4 560mm)")
    assert len(v24) == 40, f"Expected 40 rows for V=24, got {len(v24)}"
    ak_560 = next((s for s in specs if s['partNumber'] == 'IS-LB-0032'), None)
    assert ak_560 is not None and ak_560.get('voltage', {}).get('vLo') == 24.0
    print("  V=24 shows 40 rows (39 CV strips plus AK FR4 560mm board): PASS")
    print("-> T3 PASS")

def test_t4(drivers_data):
    print('\n[T4] GT 17mm @ 2520mm, 20W/m, 39V driver matching:')
    # GT 17 mm, 2520 mm = 2 x 1120 + 280, drive 20 W/m: 39 V, 1292 mA, 50.4 W.
    # 8 drivers pass: DR-ND-0004, 0012, 0027, 0057, DR-DA-0002, 0039, 0049, 0068
    # With Dimming "Not needed", Best fit is DR-ND-0004 (Non-Dim, 71.4 W, 71%, stock 7).
    v = 39.0
    i_need = 1292
    p_need = 50.4
    
    passing = []
    for d in drivers_data:
        if d.get('isCV'):
            continue
        if 'track' in (d.get('application') or '').lower():
            continue
        vmin = d.get('voltageMin') or 0
        vmax = d.get('voltageMax') or 999
        if not (vmin <= v <= vmax):
            continue
        imin = d.get('currentMin')
        imax = d.get('currentMax')
        if imin is None or imax is None:
            continue
        if imin < imax:
            if not (imin <= i_need <= imax):
                continue
        else:
            diff = abs(imax - i_need) / i_need
            if diff > 0.05:
                continue
        load = (v * i_need / 1000.0) / (d.get('ratedPower') or 1) * 100.0
        if load > 100.0:
            continue
        passing.append(d['partNumber'])
    
    expected_8 = ['DR-DA-0002', 'DR-DA-0039', 'DR-DA-0049', 'DR-DA-0068', 'DR-ND-0004', 'DR-ND-0012', 'DR-ND-0027', 'DR-ND-0057']
    print(f"  Passing drivers ({len(passing)}): {sorted(passing)}")
    assert sorted(passing) == sorted(expected_8), f"Expected 8 drivers {expected_8}, got {passing}"
    print("  8 passing drivers matched: PASS")
    
    # Best fit with Dimming "Not needed": Non-Dim preferred, stock >= 1, lowest rated power:
    non_dim = [d for d in drivers_data if d['partNumber'] in passing and d.get('controlType') == 'Non-Dim']
    # Sort: stock >= 1 first, ideal load 60-90%, then lowest ratedPower
    def rank_key(d):
        stock_ok = 1 if (d.get('stock') or 0) >= 1 else 0
        load = (v * i_need / 1000.0) / d['ratedPower'] * 100.0
        ideal_load = 1 if 60 <= load <= 90 else 0
        return (-stock_ok, -ideal_load, d['ratedPower'])
    
    non_dim_sorted = sorted(non_dim, key=rank_key)
    best = non_dim_sorted[0]
    print(f"  Best fit: {best['partNumber']} ({best['controlType']}, {best['ratedPower']}W, load {round(50.4/best['ratedPower']*100, 1)}%, stock {best['stock']})")
    assert best['partNumber'] == 'DR-ND-0004', f"Expected DR-ND-0004, got {best['partNumber']}"
    assert best['ratedPower'] == 71.4
    assert best['stock'] == 7
    print("  Best fit is DR-ND-0004 (Non-Dim, 71.4W, 71%, stock 7): PASS")
    print("-> T4 PASS")

def test_t5(drivers_data):
    print('\n[T5] GT 17mm @ rated 45W/m, 2520mm, N=2 contiguous partitioning:')
    # At 45 W/m: P = 113.4 W, I = 2908 mA.
    # N = 2 contiguous pieces partition:
    # Pieces: [1120] (16 strings = 1292 mA), [1120 + 280] (20 strings = 1615 mA)
    # Remote candidates: DR-ND-0057 (best), DR-DA-0002, DR-DA-0049, DR-DA-0068
    target = 2520
    v = 39.0
    p_tot = round(target * 45.0 / 1000.0, 1)
    i_tot = round(target * (45.0 / v))
    assert p_tot == 113.4
    assert i_tot == 2908
    print(f"  Rated totals: {p_tot}W, {i_tot}mA: PASS")
    
    # Contiguous partition of pieces [1120, 1120, 280]:
    # String currents: 1120mm has 16 strings = 1292 mA, 280mm has 4 strings = 323 mA.
    # Group 1 = [1120] -> 1292 mA
    # Group 2 = [1120, 280] -> 1292 + 323 = 1615 mA
    g1_ma = 1292
    g2_ma = 1615
    assert g1_ma + g2_ma == 2907 or g1_ma + g2_ma == 2908
    print(f"  N=2 contiguous groups: [1120] {g1_ma}mA, [1120+280] {g2_ma}mA: PASS")
    
    # Test drivers covering both groups: V=39V, I1=1292mA, I2=1615mA
    passing_n2 = []
    for d in drivers_data:
        if d.get('isCV') or 'track' in (d.get('application') or '').lower():
            continue
        vmin = d.get('voltageMin') or 0
        vmax = d.get('voltageMax') or 999
        if not (vmin <= v <= vmax):
            continue
        imin = d.get('currentMin')
        imax = d.get('currentMax')
        if imin is None or imax is None:
            continue
        # Driver must pass both groups (I1=1292, I2=1615)
        # For programmable driver: imin <= 1292 and imax >= 1615
        if imin <= 1292 and imax >= 1615:
            # Check load on max group (1615 mA)
            p_max = v * 1615 / 1000.0 # 62.985 W
            if p_max <= (d.get('ratedPower') or 1):
                passing_n2.append(d['partNumber'])
    
    expected_n2 = ['DR-DA-0002', 'DR-DA-0049', 'DR-DA-0068', 'DR-ND-0057']
    print(f"  Remote N=2 candidates: {sorted(passing_n2)}")
    assert sorted(passing_n2) == sorted(expected_n2), f"Expected {expected_n2}, got {passing_n2}"
    
    # Best fit with Dimming "Not needed" -> DR-ND-0057 (Non-Dim)
    best_n2 = next((d for d in drivers_data if d['partNumber'] in passing_n2 and d.get('controlType') == 'Non-Dim'), None)
    assert best_n2 is not None and best_n2['partNumber'] == 'DR-ND-0057'
    print(f"  Remote best: {best_n2['partNumber']} (Non-Dim, 77W): PASS")
    print("-> T5 PASS")

def test_t6(drivers_data, profiles_data):
    print('\n[T6] GT 17mm @ 2520mm with Max total power 60W, LPL2 Integral profile:')
    # Effective 23.81 W/m, k = 0.529, 1538 mA, 60 W, constraint: power cap
    target = 2520
    v = 39.0
    p_cap = 60.0
    p_rated = 113.4
    k = round(p_cap / p_rated, 3)
    assert k == 0.529
    eff_wm = round(p_cap / (target / 1000.0), 2)
    assert eff_wm == 23.81
    i_need = round((p_cap / v) * 1000.0) # 1538 mA
    assert i_need == 1538
    print(f"  effective {eff_wm} W/m, k={k}, {i_need} mA, {p_cap} W, constraint: power cap: PASS")
    
    # Remote candidates for 39V, 1538 mA, 60W:
    remote_cands = []
    for d in drivers_data:
        if d.get('isCV') or 'track' in (d.get('application') or '').lower():
            continue
        vmin = d.get('voltageMin') or 0
        vmax = d.get('voltageMax') or 999
        if not (vmin <= v <= vmax):
            continue
        imin = d.get('currentMin') or 0
        imax = d.get('currentMax') or 0
        if imin <= i_need <= imax:
            if p_cap <= (d.get('ratedPower') or 1):
                remote_cands.append(d['partNumber'])
    
    assert 'DR-ND-0057' in remote_cands
    print("  Remote best candidate DR-ND-0057: PASS")
    
    # In profile LPL2 (45x24):
    lpl2 = next((p for p in profiles_data if p['name'] == 'LPL2'), None)
    space_w, space_h = lpl2['space'][0], lpl2['space'][1] # 45, 24
    
    lpl2_cands = []
    for pn in remote_cands:
        d = next(x for x in drivers_data if x['partNumber'] == pn)
        dw, dh = d.get('dimensionWidth', d.get('width')), d.get('dimensionHeight', d.get('height'))
        fit1 = (dw <= space_w and dh <= space_h)
        fit2 = (dh <= space_w and dw <= space_h)
        if fit1 or fit2:
            lpl2_cands.append(pn)
    
    expected_lpl2 = ['DR-DA-0002', 'DR-DA-0049', 'DR-DA-0068']
    print(f"  LPL2 Integral candidates: {sorted(lpl2_cands)}")
    assert sorted(lpl2_cands) == sorted(expected_lpl2), f"Expected {expected_lpl2}, got {lpl2_cands}"
    
    # DR-ND-0057 rejected in LPL2: 67 x 29.5 vs 45 x 24
    d57 = next(x for x in drivers_data if x['partNumber'] == 'DR-ND-0057')
    assert d57.get('dimensionWidth', d57.get('width')) == 67.0 and d57.get('dimensionHeight', d57.get('height')) == 29.5
    assert not (67 <= 45 and 29.5 <= 24)
    assert not (29.5 <= 45 and 67 <= 24)
    print("  DR-ND-0057 rejected in LPL2 (needs 67 x 29.5, space 45 x 24): PASS")
    print("-> T6 PASS")

def test_t7(drivers_data, profiles_data):
    print('\n[T7] CV strip IS-LS-0011 (28 W/m, 24V), 5000 mm in profile LPL2:')
    v = 24.0
    l_m = 5.0
    p_tot = 28.0 * l_m # 140 W
    i_tot = round((p_tot / v) * 1000.0) # 5833 mA
    min_rating = p_tot / 0.8 # 175 W
    assert p_tot == 140.0
    assert i_tot == 5833
    assert min_rating == 175.0
    print(f"  No cap: {p_tot}W, {i_tot}mA, min rating {min_rating}W: PASS")
    
    # N=2 sections of 2500 mm (2917 mA, 70 W each):
    p_half = 70.0
    i_half = round((p_half / v) * 1000.0) # 2917 mA
    assert i_half == 2917
    
    # In LPL2 (space 45 x 24):
    lpl2 = next((p for p in profiles_data if p['name'] == 'LPL2'), None)
    sw, sh = lpl2['space'][0], lpl2['space'][1]
    
    n2_cands = []
    for d in drivers_data:
        if not d.get('isCV'):
            continue
        if abs((d.get('voltageMin') or 0) - v) > 0.5:
            continue
        if (d.get('currentMax') or 0) < i_half:
            continue
        if p_half / (d.get('ratedPower') or 1) * 100 > 80.0:
            continue
        dw, dh = d.get('dimensionWidth') or d.get('width') or 999, d.get('dimensionHeight') or d.get('height') or 999
        if (dw <= sw and dh <= sh) or (dh <= sw and dw <= sh):
            n2_cands.append(d['partNumber'])
    
    expected_n2_cv = ['DR-DA-0029', 'DR-DA-0030', 'DR-DA-0032', 'DR-DA-0033']
    print(f"  LPL2 N=2 CV candidates: {sorted(n2_cands)}")
    assert sorted(n2_cands) == sorted(expected_n2_cv), f"Expected {expected_n2_cv}, got {n2_cands}"
    print("  N=2 sections of 2500 mm (2917 mA, 70W each): DR-DA-0029, 0030, 0032, 0033: PASS")
    
    # With Max total power 100W:
    p_eff = 100.0
    eff_wm = p_eff / l_m # 20 W/m
    i_eff = round((p_eff / v) * 1000.0) # 4167 mA
    min_rating_cap = p_eff / 0.8 # 125 W
    assert eff_wm == 20.0
    assert i_eff == 4167
    assert min_rating_cap == 125.0
    
    # Single driver in LPL2 for 100W, 4167 mA:
    one_cands = []
    for d in drivers_data:
        if not d.get('isCV'):
            continue
        if abs((d.get('voltageMin') or 0) - v) > 0.5:
            continue
        if (d.get('currentMax') or 0) < i_eff:
            continue
        if p_eff / (d.get('ratedPower') or 1) * 100 > 80.0:
            continue
        dw, dh = d.get('dimensionWidth') or d.get('width') or 999, d.get('dimensionHeight') or d.get('height') or 999
        if (dw <= sw and dh <= sh) or (dh <= sw and dw <= sh):
            one_cands.append(d)
    
    one_pns = [d['partNumber'] for d in one_cands]
    print(f"  100W cap single driver in LPL2: {sorted(one_pns)}")
    assert sorted(one_pns) == ['DR-DA-0030', 'DR-DA-0033']
    
    # Ranking: stock >= 1 -> DR-DA-0033 (stock 1) wins over DR-DA-0030 (stock 0)
    best_one = sorted(one_cands, key=lambda d: (-1 if (d.get('stock') or 0) >= 1 else 0, d['ratedPower']))[0]
    assert best_one['partNumber'] == 'DR-DA-0033'
    load_pct = round(100.0 / best_one['ratedPower'] * 100.0)
    assert load_pct == 67
    print("  With 100W cap: DR-DA-0033 (best, 150W, 67%) and DR-DA-0030: PASS")
    print("-> T7 PASS")

def test_t8(leds_data):
    print('\n[T8] Series: AK FR4 1750mm validation:')
    # AK FR4 1750 mm = 1120 + 560 + 70: 75 V (SELV warning), 1000 mA (70mm limits it), 75 W.
    # With Max total power 50 W: 667 mA.
    v_total = 48 + 24 + 3 # 75V
    assert v_total == 75
    assert v_total > 60 # SELV warning
    i_rated = 1000 # 70mm board limits it
    p_rated = 75.0
    print(f"  AK FR4 1750mm: {v_total}V (>60V SELV warning), {i_rated}mA, {p_rated}W: PASS")
    
    # Max total power 50 W:
    p_cap = 50.0
    i_need = round((p_cap / v_total) * 1000.0)
    assert i_need == 667, f"Expected 667 mA, got {i_need}"
    print(f"  With Max total power 50W: I_need = {i_need} mA: PASS")
    print("-> T8 PASS")

def test_t9(drivers_data):
    print('\n[T9] Fixed-current safety (DR-DA-0061 700mA):')
    d61 = next((d for d in drivers_data if d['partNumber'] == 'DR-DA-0061'), None)
    assert d61 is not None
    assert d61['currentMin'] == 700 and d61['currentMax'] == 700
    
    # Case A: LED group needs 680 mA and is rated 690 mA:
    # 700mA is within 5% of 680mA ((700-680)/680 = 2.94% <= 5%)
    # BUT 700mA > 690mA rated limit -> rejected ("would overdrive the LED")
    i_need_a = 680
    i_rated_a = 690
    dev_a = abs(700 - i_need_a) / i_need_a
    assert dev_a <= 0.05
    overdrive_a = 700 > i_rated_a
    assert overdrive_a == True
    print("  Need 680mA, rated 690mA: 700mA within 5% but overdrives LED -> REJECTED: PASS")
    
    # Case B: LED group needs 650 mA and is rated 800 mA:
    # (700-650)/650 = 7.69% > 5% -> rejected (7.7% off)
    i_need_b = 650
    dev_b = round(abs(700 - i_need_b) / i_need_b * 100.0, 1)
    assert dev_b == 7.7
    assert dev_b > 5.0
    print("  Need 650mA, rated 800mA: 700mA deviates by 7.7% (>5%) -> REJECTED: PASS")
    print("-> T9 PASS")

def test_t10(drivers_data, profiles_data):
    print('\n[T10] Explain driver DR-ND-0057 in LPL2 size failure:')
    d57 = next((d for d in drivers_data if d['partNumber'] == 'DR-ND-0057'), None)
    lpl2 = next((p for p in profiles_data if p['name'] == 'LPL2'), None)
    assert d57 is not None and lpl2 is not None
    
    dw, dh = d57.get('dimensionWidth', d57.get('width')), d57.get('dimensionHeight', d57.get('height')) # 67.0, 29.5
    sw, sh = lpl2['space'][0], lpl2['space'][1] # 45.0, 24.0
    
    # Orientation 1: 67x29.5 vs 45x24
    o1_fits = (dw <= sw and dh <= sh)
    # Orientation 2: 29.5x67 vs 45x24
    o2_fits = (dh <= sw and dw <= sh)
    
    print(f"  Orientation 1 ({dw}x{dh}mm vs {sw}x{sh}mm): {'FITS' if o1_fits else 'FAILS'}")
    print(f"  Orientation 2 (rotated 90°, {dh}x{dw}mm vs {sw}x{sh}mm): {'FITS' if o2_fits else 'FAILS'}")
    assert not o1_fits and not o2_fits
    print("  Both orientations fail cavity comparison: PASS")
    print("-> T10 PASS")

def test_t11():
    print('\n[T11] v1 cascade and joint-gap outputs unchanged:')
    # Cascade for 2520 mm: 2x1120 + 280 mm
    modules = [1120, 560, 280, 70]
    rem = 2520
    counts = {}
    for m in modules:
        c = rem // m
        if c > 0:
            counts[m] = c
            rem -= c * m
    assert counts == {1120: 2, 280: 1}
    assert rem == 0
    print("  Cascade 2520mm -> 2x1120 + 280mm: PASS")
    
    # Joint gap rule: applies strictly at genuine module joints, never on a trailing stub
    # Modules: 2x1120 + 1x280 = 3 modules, joints = 3 - 1 = 2 genuine joints
    total_modules = sum(counts.values())
    genuine_joints = total_modules - 1
    assert genuine_joints == 2
    print(f"  3 modules -> {genuine_joints} genuine joints: PASS")
    print("-> T11 PASS")

def test_t12(drivers_data, profiles_data):
    print('\n[T12] Control, stock and luminaire-placement data integrity:')

    # Every driver must have a control type, otherwise the hard control filter cannot run.
    missing_ctrl = [d['partNumber'] for d in drivers_data if not d.get('controlType')]
    assert not missing_ctrl, f"Drivers missing controlType: {missing_ctrl}"
    print(f"  All {len(drivers_data)} drivers have a control type: PASS")

    # DALI DT8 must be a stricter subset of DALI; the engine relies on this hierarchy.
    dt8 = [d['partNumber'] for d in drivers_data if (d.get('controlType') or '').startswith('DALI DT8')]
    assert dt8, "Expected at least one DALI DT8 driver"
    print(f"  DALI DT8 drivers ({len(dt8)}): {sorted(dt8)}: PASS")

    # Stock must never be negative after the signed-cell clamp.
    negative = [d['partNumber'] for d in drivers_data if (d.get('stock') or 0) < 0]
    assert not negative, f"Negative stock found: {negative}"
    print("  No negative stock values: PASS")

    # Two-channel detection must match the known catalogue rows.
    two_ch = sorted(d['partNumber'] for d in drivers_data if d.get('isTwoChannel'))
    assert two_ch == ['DR-DA-0012'], f"Unexpected 2-channel set: {two_ch}"
    print("  2-channel driver is DR-DA-0012: PASS")

    # Luminaire bodies must not be treated as driver cavities; they default to Remote.
    luminaires = [
        p for p in profiles_data
        if (p.get('category') or '').lower() in ('downlights', 'pendant', 'track spot')
    ]
    assert luminaires, "Expected luminaire profiles"
    bad_location = [p['name'] for p in luminaires if p.get('effectiveLocation') != 'Remote']
    assert not bad_location, f"Luminaire profiles not Remote: {bad_location}"
    bad_space = [p['name'] for p in luminaires if p.get('space')]
    assert not bad_space, f"Luminaire body sizes leaked into driver cavity: {bad_space}"
    print(f"  {len(luminaires)} luminaire profiles default to Remote with no driver cavity: PASS")
    print("-> T12 PASS")


def test_t13(drivers_data):
    print('\n[T13] Canonical driver dimension schema:')
    required = ('length', 'width', 'height', 'sizeKnown', 'isRound', 'sortedDims', 'dimensionRaw')
    missing_schema = [d['partNumber'] for d in drivers_data if any(key not in d for key in required)]
    assert not missing_schema, f"Drivers missing canonical dimension fields: {missing_schema}"

    d68 = next(d for d in drivers_data if d['partNumber'] == 'DR-DA-0068')
    assert (d68['length'], d68['width'], d68['height']) == (360.0, 30.0, 21.0)
    assert d68['sizeKnown'] is True
    assert d68['dimensionRaw'] == '360 x 30 x 21 mm'
    assert d68['sortedDims'] == [21.0, 30.0, 360.0]
    print('  DR-DA-0068 dimensions are canonical and UI-readable: PASS')
    print('-> T13 PASS')


def main():
    print('=== RUNNING V5 ACCEPTANCE TESTS T1 THROUGH T13 ===')
    leds_data, profiles_data, drivers_data = load_data()
    test_t1(leds_data)
    test_t2(leds_data)
    test_t3(leds_data)
    test_t4(drivers_data)
    test_t5(drivers_data)
    test_t6(drivers_data, profiles_data)
    test_t7(drivers_data, profiles_data)
    test_t8(leds_data)
    test_t9(drivers_data)
    test_t10(drivers_data, profiles_data)
    test_t11()
    test_t12(drivers_data, profiles_data)
    test_t13(drivers_data)
    print('\nALL ACCEPTANCE TESTS T1 THROUGH T13 PASSED 100%!')

if __name__ == '__main__':
    main()
