"""scripts/build_data.py
Build script for Light Forms LED Studio (v4).
Converts:
  - LightForms_Part_Numbering_System.xlsx (sheets: Combined Parts, IS-LB, IS-CB, IS-LS, IS-LC)
  - LightForms_Profiles_Driver_Placement.xlsx (sheet: Profiles)
  - Driver_master_-_completed.xlsx (sheet: Sheet1)
Into:
  - src/data/leds.json & public/leds.json
  - src/data/profiles.json & public/profiles.json
  - src/data/drivers.json & public/drivers.json
  - data_issues.md
"""

import os
import sys
import re
import json
import openpyxl

WORKSPACE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(WORKSPACE_DIR, 'src', 'data')
PUBLIC_DIR = os.path.join(WORKSPACE_DIR, 'public')
os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(PUBLIC_DIR, exist_ok=True)

# In these categories the sheet's size column is the luminaire body/cutout,
# not a driver compartment. Drivers are external by default.
LUMINAIRE_CATEGORIES = {'downlights', 'pendant', 'track spot'}

# COB operating-current rule (2026-12 master sheet):
#   I_op = (W_piece / V) * 0.85 power factor, kept exact.
#   The selected driver's step grid resolves the final programmed setpoint.
# The master Voltage column (36 V, 45.2 V for IS-CB-0068) is authoritative for
# COBs. The supplier part name is preserved exactly as written in the workbook
# (e.g. ...-33.3V-...); the electrical rating is carried separately in
# voltage.vLo/vHi and shown beside the name in the UI.
# Keep in sync with COB_POWER_FACTOR in src/algorithm/arrangementEngine.ts.
COB_POWER_FACTOR = 0.85


def cob_operating_current_ma(w_piece, v_lo):
    """COB needed current: (W / V) * 0.85 PF, kept exact (driver grid sets it)."""
    if not w_piece or not v_lo or w_piece <= 0 or v_lo <= 0:
        return None
    return (w_piece / v_lo) * 1000.0 * COB_POWER_FACTOR


# ─────────────────────────────────────────────────────────────────────────────
# 1. PARSING PROFILES
# ─────────────────────────────────────────────────────────────────────────────

def parse_profiles(source_path=None):
    path = source_path or os.path.join(WORKSPACE_DIR, 'LightForms_Profiles_Driver_Placement.xlsx')
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb['Profiles']
    
    profiles = []
    issues = []
    
    for r in range(2, ws.max_row + 1):
        name_val = ws.cell(r, 2).value
        if not name_val:
            continue
        name = str(name_val).strip()
        category = str(ws.cell(r, 1).value or '').strip()
        prof_type = ws.cell(r, 3).value
        mounting = ws.cell(r, 4).value
        width_val = ws.cell(r, 5).value
        height_val = ws.cell(r, 6).value
        space_val = ws.cell(r, 7).value
        placement_val = ws.cell(r, 8).value
        notes_val = ws.cell(r, 9).value
        
        space_str = str(space_val).strip() if space_val is not None else None
        placement_str = str(placement_val).strip() if placement_val is not None else None
        notes_str = str(notes_val).strip() if notes_val is not None else None
        
        # Parse space
        space_nums = None
        space_type = None
        if space_str and space_str != '-':
            cleaned = space_str.replace('X', 'x').replace('*', 'x')
            parts = re.findall(r'(\d+(?:\.\d+)?)', cleaned)
            if len(parts) == 2:
                space_nums = [float(parts[0]), float(parts[1])]
                space_type = '2d'
            elif len(parts) >= 3:
                space_nums = [float(p) for p in parts[:3]]
                space_type = '3d'
        
        # Placement
        eff_location = 'unknown'
        location_inferred = not bool(placement_str)
        if placement_str:
            p_lower = placement_str.lower()
            if 'integral' in p_lower:
                eff_location = 'Integral'
            elif 'remote' in p_lower:
                eff_location = 'Remote'

        body_space = None
        body_space_type = None
        if category.strip().lower() in LUMINAIRE_CATEGORIES and space_nums:
            # G-column is the only size data for these profiles. Keep it as the
            # driver cavity so an explicit Integral selection can check fit,
            # and mirror it as body/cutout metadata.
            body_space = space_nums
            body_space_type = space_type

        if eff_location == 'unknown':
            # Luminaires (downlights / pendants / track spots) normally carry
            # the driver remotely; the Excel size column is the body/cutout.
            # Auto therefore stays Remote, while an explicit Integral choice
            # still checks the same workbook dimensions.
            if category.strip().lower() in LUMINAIRE_CATEGORIES:
                eff_location = 'Remote'
            elif space_nums:
                eff_location = 'Integral'
            else:
                eff_location = 'unknown'
        
        item = {
            'id': name,
            'name': name,
            'category': category,
            'type': str(prof_type).strip() if prof_type else None,
            'mounting': str(mounting).strip() if mounting else None,
            'crossSectionWidth': str(width_val).strip() if width_val else None,
            'crossSectionHeight': str(height_val).strip() if height_val else None,
            'spaceRaw': space_str,
            'space': space_nums,
            'spaceType': space_type,
            'bodySpaceRaw': space_str if body_space else None,
            'bodySpace': body_space,
            'bodySpaceType': body_space_type,
            'placement': placement_str,
            'effectiveLocation': eff_location,
            'locationInferred': location_inferred,
            'notes': notes_str
        }
        profiles.append(item)
    
    return profiles, issues

# ─────────────────────────────────────────────────────────────────────────────
# 2. PARSING DRIVERS
# ─────────────────────────────────────────────────────────────────────────────

def parse_drivers():
    path = os.path.join(WORKSPACE_DIR, 'Driver_master_-_completed.xlsx')
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb['Sheet1']
    
    drivers = []
    issues = []
    
    for r in range(2, ws.max_row + 1):
        # Col 2 is PART NUMBER
        pn_val = ws.cell(r, 2).value
        if not pn_val:
            continue
        pn = str(pn_val).strip()
        name_val = str(ws.cell(r, 3).value or '').strip()
        dim_raw = ws.cell(r, 4).value
        control_raw = ws.cell(r, 5).value
        selv_raw = ws.cell(r, 6).value
        app_raw = str(ws.cell(r, 7).value or '').strip()
        v_raw = ws.cell(r, 8).value
        i_max_raw = ws.cell(r, 9).value
        i_min_raw = ws.cell(r, 10).value
        p_raw = ws.cell(r, 11).value
        eff_raw = ws.cell(r, 12).value
        stock_raw = ws.cell(r, 13).value
        source_raw = ws.cell(r, 14).value
        
        # Check if row has electrical specs
        if not app_raw and not v_raw and not p_raw:
            issues.append(f'Driver `{pn}` excluded: missing all electrical specifications (name: {name_val})')
            continue
            
        dim_str = str(dim_raw).strip() if dim_raw is not None else None
        
        # Dimensions parsing
        length, width, height = None, None, None
        is_round = False
        size_known = False
        sorted_dims = None
        vol_mm3 = None
        
        if dim_str and dim_str != '-' and dim_str.lower() != 'tbc':
            round_match = re.search(r'[Øø]\s*(\d+(?:\.\d+)?)\s*[xX*]\s*(\d+(?:\.\d+)?)', dim_str)
            if round_match:
                dia = float(round_match.group(1))
                thk = float(round_match.group(2))
                length = thk
                width = dia
                height = dia
                is_round = True
                size_known = True
                sorted_dims = sorted([dia, dia, thk])
                vol_mm3 = 3.14159 * (dia / 2.0)**2 * thk
            else:
                parts = re.findall(r'(\d+(?:\.\d+)?)', dim_str.replace(',', '.'))
                if len(parts) >= 3:
                    f_parts = [float(p) for p in parts[:3]]
                    length = f_parts[0]
                    width = f_parts[1]
                    height = f_parts[2]
                    size_known = True
                    sorted_dims = sorted(f_parts)
                    vol_mm3 = f_parts[0] * f_parts[1] * f_parts[2]
                elif len(parts) == 2:
                    f_parts = [float(p) for p in parts[:2]]
                    width = f_parts[0]
                    height = f_parts[1]
                    size_known = False
        
        # Control type normalization
        control_norm = 'Non-Dim'
        c_str = str(control_raw or '').strip()
        if 'dt8' in c_str.lower():
            control_norm = 'DALI DT8'
        elif 'dali' in c_str.lower():
            control_norm = 'DALI'
        elif '1-10' in c_str.lower() or '0-10' in c_str.lower():
            control_norm = '1-10V'
        elif 'phase' in c_str.lower() or 'triac' in c_str.lower():
            control_norm = 'Phase-cut'
        elif 'casambi' in c_str.lower():
            control_norm = 'Casambi'
        elif 'non-dim' in c_str.lower() or 'nondim' in c_str.lower():
            control_norm = 'Non-Dim'
        elif c_str:
            control_norm = c_str
        
        # Application (CC vs CV)
        is_cv = 'voltage' in app_raw.lower() or pn == 'DR-PS-0015'
        app_norm = 'Constant Voltage' if is_cv else 'Constant Current'
        if 'track' in app_raw.lower():
            app_norm = 'Track / ' + app_norm
        
        # Voltage
        v_str = str(v_raw).strip() if v_raw is not None else ''
        v_min, v_max = None, None
        v_parts = re.findall(r'(\d+(?:\.\d+)?)', v_str)
        if len(v_parts) == 1:
            val = float(v_parts[0])
            v_min, v_max = val, val
        elif len(v_parts) >= 2:
            v_min = float(v_parts[0])
            v_max = float(v_parts[1])
            if v_min > v_max:
                v_min, v_max = v_max, v_min
        
        if is_cv and v_min and not v_max:
            v_max = v_min
        if v_min and v_max and v_min == v_max and not is_cv:
            if 'voltage' in app_raw.lower() or 'dr-ps' in pn.lower() or 'dr-cv' in pn.lower():
                is_cv = True
                app_norm = 'Constant Voltage'
        
        # Current
        def parse_i(raw_val):
            if raw_val is None:
                return None
            s = str(raw_val).strip()
            if not s or s == '-':
                return None
            m_a = re.search(r'(\d+(?:\.\d+)?)\s*A(?![A-Za-z])', s)
            if m_a:
                return int(round(float(m_a.group(1)) * 1000.0))
            nums = re.findall(r'(\d+(?:\.\d+)?)', s)
            if nums:
                val = float(nums[0])
                if val < 20:
                    return int(round(val * 1000.0))
                return int(round(val))
            return None
        
        i_max = parse_i(i_max_raw)
        i_min = parse_i(i_min_raw)
        
        # Rated power
        rated_p = None
        if p_raw is not None:
            p_nums = re.findall(r'(\d+(?:\.\d+)?)', str(p_raw))
            if p_nums:
                rated_p = float(p_nums[0])
        
        if v_min is None or rated_p is None:
            issues.append(f'Driver `{pn}` excluded: missing voltage or rated power')
            continue
            
        # Efficiency
        eff = None
        if eff_raw is not None:
            eff_nums = re.findall(r'(\d+(?:\.\d+)?)', str(eff_raw))
            if eff_nums:
                eff = float(eff_nums[0])
        
        # Stock (keep the sign so negative source values are detected)
        stock = None
        stock_clamped_from = None
        if stock_raw is not None:
            stk_match = re.search(r'-?\d+', str(stock_raw))
            if stk_match:
                stock = int(stk_match.group(0))
                if stock < 0:
                    stock_clamped_from = stock
                    stock = 0
        
        # Two-channel: name or source notes (e.g. "2CH", "2 ch", "2ch")
        two_ch_hay = f"{name_val} {source_raw or ''}".lower()
        is_two_channel = bool(
            re.search(r'\b2\s*[- ]?\s*ch\b|\b2\s*[- ]?\s*channel\b|dual[-\s]?channel', two_ch_hay)
        )

        flags = []
        if not name_val:
            flags.append('Driver name missing in master sheet')
        if not size_known:
            flags.append('Dimensions unlisted in master sheet')
        if eff is None:
            flags.append('Efficiency unlisted in master sheet')
        if is_two_channel:
            flags.append('2-channel driver: independent channel current/power not modeled')
        if stock_clamped_from is not None:
            flags.append(f'Negative stock ({stock_clamped_from}) clamped to 0')
        if source_raw and 'not found' in str(source_raw).lower():
            flags.append('Master sheet marks one or more fields NOT FOUND')
        
        driver_item = {
            'partNumber': pn,
            'driverName': name_val,
            'dimensionRaw': dim_str,
            'dimensions': dim_str,
            'length': length,
            'width': width,
            'height': height,
            'isRound': is_round,
            'sizeKnown': size_known,
            'sortedDims': sorted_dims,
            'volumeMm3': vol_mm3,
            'controlType': control_norm,
            'selv': str(selv_raw).strip() if selv_raw else None,
            'application': app_norm,
            'isCV': is_cv,
            'isTwoChannel': is_two_channel,
            'voltageMin': v_min,
            'voltageMax': v_max,
            'voltageRaw': v_str,
            'currentMax': i_max,
            'currentMin': i_min,
            'currentMaxRaw': str(i_max_raw).strip() if i_max_raw else None,
            'currentMinRaw': str(i_min_raw).strip() if i_min_raw else None,
            'ratedPower': rated_p,
            'ratedPowerRaw': str(p_raw).strip() if p_raw else None,
            'efficiency': eff,
            'stock': stock,
            'dataSource': str(source_raw).strip() if source_raw else None,
            'flags': flags
        }
        drivers.append(driver_item)
    
    return drivers, issues

# ─────────────────────────────────────────────────────────────────────────────
# 3. PARSING LEDS & M-VARIANTS & CREATING SPEC GROUPS & FAMILIES
# ─────────────────────────────────────────────────────────────────────────────

def parse_leds():
    path = os.path.join(WORKSPACE_DIR, 'LightForms_Part_Numbering_System.xlsx')
    wb = openpyxl.load_workbook(path, data_only=True)
    
    cp = wb['Combined Parts']
    is_lb = wb['IS-LB']
    is_cb = wb['IS-CB']
    is_ls = wb['IS-LS']
    is_lc = wb['IS-LC']
    
    # 3a. Read M-variants from IS-LB
    lb_m_variants = {}
    for r in range(2, is_lb.max_row + 1):
        pn_val = is_lb.cell(r, 1).value
        desc_val = is_lb.cell(r, 2).value
        used_in_val = is_lb.cell(r, 7).value
        if pn_val and '-M' in str(pn_val):
            full_pn = str(pn_val).strip()
            desc = str(desc_val).strip() if desc_val else ''
            base_pn = full_pn.split('-M')[0]
            
            cct = extract_cct_code(desc) or extract_cct_code(full_pn)
            
            lb_m_variants.setdefault(base_pn, []).append({
                'partNumber': full_pn,
                'name': desc,
                'cct': cct,
                'usedIn': str(used_in_val).strip() if used_in_val else None
            })
    
    # 3b. Read Used In from IS-CB
    cb_used_in = {}
    for r in range(2, is_cb.max_row + 1):
        pn = str(is_cb.cell(r, 1).value or '').strip()
        used = is_cb.cell(r, 7).value
        if pn and used:
            cb_used_in[pn] = str(used).strip()
            
    # 3c. Parse base rows from Combined Parts
    base_rows = []
    issues = []
    
    for r in range(2, cp.max_row + 1):
        bpn = str(cp.cell(r, 1).value or '').strip()
        desc = str(cp.cell(r, 2).value or '').strip()
        var_count = cp.cell(r, 3).value
        source_type = str(cp.cell(r, 4).value or '').strip()
        v_col = str(cp.cell(r, 5).value or '').strip()
        max_mA = cp.cell(r, 6).value
        cut_len = cp.cell(r, 7).value
        family_raw = cp.cell(r, 8).value
        try:
            workbook_family = int(family_raw) if family_raw is not None and str(family_raw).strip() != '' else None
        except (TypeError, ValueError):
            workbook_family = None
        
        if not bpn:
            continue
            
        base_rows.append({
            'row': r,
            'bpn': bpn,
            'desc': desc,
            'var_count': var_count,
            'source_type': source_type,
            'v_col': v_col,
            'max_mA': max_mA,
            'cut_len': cut_len,
            'workbook_family': workbook_family,
        })
    
    expanded_rows = []
    for row in base_rows:
        if row['bpn'] in ['IS-LB-0001', 'IS-LB-0001-M01']:
            expanded_rows.append({
                **row,
                'bpn': 'IS-LB-0001-M01',
                'desc': 'FH-17x1000mm-MCPCB-CC-827-2835-0.2W-35.4W/m-30V-2.5-VOI200LN02271NS10P20M16SM28',
                'var_count': 10
            })
            expanded_rows.append({
                'row': row['row'],
                'bpn': 'IS-LB-0001-M11',
                'desc': 'FH-17x1000mm-MCPCB-CC-940-2835-0.5W-57W/m-30V-2.5-VOI200LN05401NS10P20M16SM28',
                'var_count': 1,
                'source_type': row['source_type'],
                'v_col': row['v_col'],
                'max_mA': row['max_mA'],
                'cut_len': row['cut_len'],
                'workbook_family': row['workbook_family'],
            })
        else:
            expanded_rows.append(row)
    
    led_specs = []
    
    for item in expanded_rows:
        bpn = item['bpn']
        desc = item['desc']
        src_raw = item['source_type']
        v_col = item['v_col']
        max_mA = item['max_mA']
        cut_len_raw = item['cut_len']
        
        if 'IS-CB' in src_raw:
            source = 'COB'
        elif 'IS-LS' in src_raw:
            source = 'STRIP'
        elif 'IS-LB' in src_raw:
            source = 'BOARD'
        elif 'IS-LC' in src_raw:
            source = 'CHIP'
        else:
            source = 'BOARD'
            
        is_cv = '-CV-' in desc or '-CV' in desc
        drive_type = 'CV' if is_cv else 'CC'

        v_lo, v_hi, v_display, v_conflict = parse_voltage(desc, v_col, column_authoritative=True)

        # Normalize COB single-value voltages to catalog style (36V, not 36.0V).
        if source == 'COB' and v_lo is not None and v_hi is not None and v_lo == v_hi:
            v_lo = format_voltage_value(v_lo)
            v_hi = v_lo
            v_display = format_volt_display(v_lo)
        # Supplier names are kept verbatim. The master column remains the
        # electrical rating, so a name/column voltage difference is expected
        # and is not reported as a data conflict.
        if source == 'COB' and v_lo is not None and v_lo > 0:
            v_conflict = None
        w_val, is_per_m = parse_power(desc)
        len_mm, wid_mm, is_dia = parse_dimensions(desc)
        
        w_per_m = None
        w_piece = None
        power_basis = 'per_m' if is_per_m else 'per_piece'
        
        if source == 'COB':
            power_basis = 'per_piece'
            w_piece = w_val
        elif source == 'CHIP':
            power_basis = 'per_piece'
            w_piece = w_val
        elif source == 'STRIP':
            power_basis = 'per_m'
            w_per_m = w_val
        elif source == 'BOARD':
            if is_per_m:
                power_basis = 'per_m'
                w_per_m = w_val
                if len_mm and w_val is not None:
                    w_piece = round(w_val * (len_mm / 1000.0), 2)
            else:
                power_basis = 'per_piece'
                w_piece = w_val
                if len_mm and len_mm > 0 and w_val is not None:
                    w_per_m = round(w_val / (len_mm / 1000.0), 2)
        
        rated_mA = None
        if max_mA:
            m_nums = re.findall(r'(\d+)', str(max_mA))
            if m_nums:
                rated_mA = int(m_nums[0])
        elif v_lo and (w_per_m or w_piece):
            if power_basis == 'per_m' and w_per_m and v_lo > 0:
                rated_mA = round((w_per_m / v_lo) * 1000.0)
            elif power_basis == 'per_piece' and w_piece and v_lo > 0:
                rated_mA = round((w_piece / v_lo) * 1000.0)

        # rated_mA stays the nameplate rating; the COB operating current is separate.
        cob_operating_ma = None
        cob_current_flag = None
        if source == 'COB' and w_piece and v_lo:
            cob_operating_ma = round(cob_operating_current_ma(w_piece, v_lo), 2)
            if cob_operating_ma is not None:
                cob_current_flag = (
                    f'COB operating current = ({w_piece}W / {v_lo}V) x {COB_POWER_FACTOR} PF '
                    f'-> {cob_operating_ma:.2f} mA exact'
                )
        
        string_code = parse_string_code(desc)
        string_pitch = derive_string_pitch(desc, len_mm, string_code)
        
        cut_pitch_sheet = parse_sheet_cut_pitch(cut_len_raw)
        cut_pitch_used, pitch_flag = calculate_used_cut_pitch(source, bpn, cut_pitch_sheet, string_pitch)
        
        status = 'ok'
        needs_field = None
        if source == 'CHIP':
            status = 'chip'
        elif v_lo is None or v_lo <= 0:
            status = 'needs_data'
            needs_field = 'voltage'
        elif (w_per_m is None and w_piece is None) or ((w_per_m or 0) <= 0 and (w_piece or 0) <= 0):
            status = 'needs_data'
            needs_field = 'power'
        
        flags = []
        if v_conflict:
            flags.append(v_conflict)
        if cob_current_flag:
            flags.append(cob_current_flag)
        if pitch_flag:
            flags.append(pitch_flag)
        
        is_tunable = is_tunable_or_multi_channel(desc)
        if is_tunable:
            flags.append('Tunable / Multi-channel: requires multi-channel or DT8 driver')
            
        arr_mode = determine_default_arrangement_mode(source, bpn, desc)
        topo = determine_default_topology(source, bpn, desc)
        
        used_in_str = None
        if bpn in cb_used_in:
            used_in_str = cb_used_in[bpn]
        
        ccts = get_cct_variants_for_row(bpn, desc, lb_m_variants)
        
        spec_item = {
            'partNumber': bpn,
            'name': desc,
            'source': source,
            'driveType': drive_type,
            'status': status,
            'needsField': needs_field,
            'workbookFamily': item.get('workbook_family'),
            'voltage': {
                'vLo': v_lo,
                'vHi': v_hi,
                'isRange': v_lo != v_hi if (v_lo and v_hi) else False,
                'display': v_display
            },
            'power': {
                'wPerM': w_per_m,
                'wPiece': w_piece,
                'powerBasis': power_basis,
                'ratedPower': w_per_m if power_basis == 'per_m' else w_piece
            },
            'ratedCurrent_mA': rated_mA,
            'operatingCurrent_mA': cob_operating_ma,
            'dimensions': {
                'lengthMm': len_mm,
                'widthMm': wid_mm,
                'isDiameter': is_dia
            },
            'strings': {
                'code': string_code,
                'stringPitchMm': string_pitch
            },
            'cutting': {
                'sheetCutPitchMm': cut_pitch_sheet,
                'usedCutPitchMm': cut_pitch_used,
                'isMissing': cut_pitch_used is None and arr_mode in ['MODULAR+CUT', 'CUT-TO-LENGTH']
            },
            'arrangementMode': arr_mode,
            'topology': topo,
            'isTunable': is_tunable,
            'usedInRaw': used_in_str,
            'cctVariants': ccts,
            'flags': flags
        }
        led_specs.append(spec_item)
    
    spec_groups = build_spec_groups(led_specs)
    families = build_families(led_specs, spec_groups)
    
    return led_specs, spec_groups, families, issues

# ─────────────────────────────────────────────────────────────────────────────
# HELPER FUNCTIONS FOR LED PARSING
# ─────────────────────────────────────────────────────────────────────────────

def extract_cct_code(text):
    if not text:
        return ''
    m = re.search(r'[- ]([891][2-6][0-9](?:\s*-\s*[891][2-6][0-9])?|[891][2-6][0-9]\([A-Za-z]\)|RGBW\+?\d*K?|RGBW\s*DMX|RGBW\s*Pixel|RGBW\([^\)]+\)|Tunable)(?:[- ]|$)', text)
    if m:
        return m.group(1).strip()
    return ''

def format_voltage_value(v):
    """Whole-number voltages serialize as ints (36, not 36.0) to match catalog style."""
    return int(v) if float(v).is_integer() else v


def format_volt_display(v):
    return f'{format_voltage_value(v)}V'


def parse_voltage(desc, v_col, column_authoritative=False):
    m_range = re.search(r'\((\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\)\s*[Vv]', desc)
    if m_range:
        v_lo = float(m_range.group(1))
        v_hi = float(m_range.group(2))
        return v_lo, v_hi, f'{v_lo}-{v_hi}V', None

    m = re.search(r'(?<![\d.A-Za-z])(\d+(?:\.\d+)?)[Vv](?![A-Za-z0-9])', desc)
    if m:
        v_lo = float(m.group(1))
        conflict = None
        if v_col:
            m_col = re.search(r'^(\d+(?:\.\d+)?)\s*[Vv]', str(v_col).strip())
            if m_col:
                v_col_val = format_voltage_value(float(m_col.group(1)))
                if abs(v_lo - v_col_val) > 0.5:
                    if column_authoritative:
                        # Master column wins; the name text stays untouched.
                        conflict = f'Name shows {v_lo}V; master column rates {v_col_val}V (column rating applied)'
                        v_lo = v_col_val
                    else:
                        conflict = f'Voltage conflict: name specifies {v_lo}V, column specifies {v_col_val}V (name applied)'
        return v_lo, v_lo, f'{v_lo}V', conflict

    if v_col:
        m2 = re.search(r'^(\d+(?:\.\d+)?)\s*[Vv]', str(v_col).strip())
        if m2:
            v_val = format_voltage_value(float(m2.group(1)))
            return v_val, v_val, format_volt_display(v_val), None
            
    return None, None, 'Unknown', 'Missing voltage in name and column'

def parse_power(desc):
    v_pos = len(desc)
    m_range = re.search(r'\((\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\)\s*[Vv]', desc)
    if m_range:
        v_pos = m_range.start()
    else:
        m = re.search(r'(?<![\d.A-Za-z])(\d+(?:\.\d+)?)[Vv](?![A-Za-z0-9])', desc)
        if m:
            v_pos = m.start()
            
    sub = desc[:v_pos]
    w_matches = list(re.finditer(r'(?<![\d.A-Za-z])(\d+(?:\.\d+)?)\s*W(/m)?(?![A-Za-z0-9])', sub, re.IGNORECASE))
    if w_matches:
        last_m = w_matches[-1]
        w_val = float(last_m.group(1))
        is_per_m = bool(last_m.group(2))
        return w_val, is_per_m
        
    return None, False

def parse_dimensions(desc):
    m_dia = re.search(r'[øØ]\s*(\d+(?:\.\d+)?)', desc)
    if m_dia:
        dia = float(m_dia.group(1))
        return dia, dia, True
        
    m_m = re.search(r'(\d+(?:\.\d+)?)\s*mm\s*[xX*]\s*(\d+(?:\.\d+)?)\s*m(?![a-zA-Z])', desc)
    if m_m:
        w_mm = float(m_m.group(1))
        l_mm = float(m_m.group(2)) * 1000.0
        return l_mm, w_mm, False
        
    m_dims = re.search(r'\(?(\d+(?:\.\d+)?)\s*[xX*]\s*(\d+(?:\.\d+)?)\)?\s*mm', desc)
    if m_dims:
        d1 = float(m_dims.group(1))
        d2 = float(m_dims.group(2))
        length = max(d1, d2)
        width = min(d1, d2)
        return length, width, False
        
    return None, None, False

def parse_string_code(desc):
    m = re.search(r'\b(\d+[sS]\d+[pP]|\d+[pP]\d+[sS]|NS\d+P\d+|C\d+[pP]\d+[sS]|C\d+[sS]\d+[pP])\b', desc)
    if m:
        return m.group(1).upper()
    return None

def derive_string_pitch(desc, length_mm, string_code):
    if not length_mm:
        return None
    d_upper = desc.upper()
    if 'GT-' in d_upper or 'GT(' in d_upper or 'GT ' in d_upper:
        return 70.0
    if 'FH-' in d_upper:
        if '17X1000' in d_upper or '12X1000' in d_upper:
            return 50.0
        elif '8X1000' in d_upper:
            return 100.0
        elif '20X1000' in d_upper or '20X500' in d_upper or '20X125' in d_upper:
            return 125.0
    return None

def parse_sheet_cut_pitch(cut_raw):
    if not cut_raw:
        return None
    s = str(cut_raw).strip()
    if s == '-' or s.lower() == 'n/a':
        return None
    nums = re.findall(r'(\d+(?:\.\d+)?)', s)
    if nums:
        return float(nums[0])
    return None

def calculate_used_cut_pitch(source, bpn, sheet_pitch, string_pitch):
    if source in ['COB', 'CHIP']:
        return None, None
    if bpn in ['IS-LB-0035', 'IS-LB-0025', 'IS-LB-0026', 'IS-LB-0027', 'IS-LB-0028', 'IS-LB-0040', 'IS-LB-0046-M01', 'IS-LB-0047-M01']:
        return None, None
    if bpn in ['IS-LB-0031', 'IS-LB-0032', 'IS-LB-0033']:
        return None, None
        
    if bpn.startswith('IS-LS-'):
        nums = re.findall(r'\d+', bpn)
        if nums:
            num = int(nums[0])
            if 39 <= num <= 49:
                return None, 'No cut pitch in sheet (cutting blocked)'
            
    if bpn == 'IS-LS-0036' or bpn == 'IS-LS-0036-M01':
        return 83.0, 'Sheet pitch 50mm adjusted to 83mm for high-efficacy strip cut unit'
    if bpn == 'IS-LS-0037':
        return 50.0, None
    if bpn == 'IS-LS-0038':
        return 100.0, None
        
    if string_pitch:
        if sheet_pitch is not None:
            if (sheet_pitch % string_pitch) != 0:
                k = int(sheet_pitch // string_pitch) + 1
                adjusted = float(k * string_pitch)
                return adjusted, f'Sheet cut pitch {sheet_pitch}mm is not a multiple of {string_pitch}mm string pitch, using {adjusted}mm'
            return sheet_pitch, None
        else:
            return string_pitch, f'Using string pitch {string_pitch}mm as cut pitch'
            
    if sheet_pitch:
        return sheet_pitch, None
        
    if source == 'STRIP':
        return 25.0, None
        
    return None, None

def determine_default_arrangement_mode(source, bpn, desc):
    if source in ['COB', 'CHIP']:
        return 'FIXED'
    if bpn in ['IS-LB-0035', 'IS-LB-0025', 'IS-LB-0026', 'IS-LB-0027', 'IS-LB-0028', 'IS-LB-0040', 'IS-LB-0046-M01', 'IS-LB-0047-M01']:
        return 'FIXED'
    if bpn in ['IS-LB-0031', 'IS-LB-0032', 'IS-LB-0033']:
        return 'MODULAR'
    if 'GT-(17x' in desc or 'TR-LLE' in desc or 'FH-274' in desc or 'FH-560x20' in desc or 'FH-1120x20' in desc or 'FH-20x' in desc:
        return 'MODULAR+CUT'
    if source == 'STRIP' or '1000mm' in desc or '1200mm' in desc or '1184mm' in desc:
        return 'CUT-TO-LENGTH'
    return 'MODULAR+CUT'

def determine_default_topology(source, bpn, desc):
    if source in ['COB', 'CHIP']:
        return 'single'
    if bpn in ['IS-LB-0031', 'IS-LB-0032', 'IS-LB-0033']:
        return 'series-add'
    return 'parallel-add'

def is_tunable_or_multi_channel(desc):
    d = desc.lower()
    return 'rgbw' in d or 'pixel' in d or 'dmx' in d or 'tunable' in d or bool(re.search(r'\b\d{3}-\d{3}\b', desc))

def get_cct_variants_for_row(bpn, desc, lb_m_variants):
    base_id = bpn.split('-M')[0]
    if base_id in lb_m_variants:
        return lb_m_variants[base_id]
        
    cct = extract_cct_code(desc)
    return [{
        'partNumber': bpn,
        'name': desc,
        'cct': cct or 'Std',
        'usedIn': None
    }]

def build_spec_groups(led_specs):
    groups = {}
    
    for item in led_specs:
        desc = item['name']
        v_lo = item['voltage']['vLo']
        w = item['power']['ratedPower']
        is_per_m = item['power']['powerBasis'] == 'per_m'
        
        m = re.search(r'[- ]([891][2-6][0-9](?:\s*-\s*[891][2-6][0-9])?|[891][2-6][0-9]\([A-Za-z]\)|RGBW\+?\d*K?|RGBW\s*DMX|RGBW\s*Pixel|RGBW\([^\)]+\)|Tunable)(?:[- ]|$)', desc)
        if m:
            prefix = desc[:m.start()].strip(' -')
        else:
            prefix = desc
            
        key = (item['source'], prefix, v_lo, w, is_per_m)
        groups.setdefault(key, []).append(item)
        
    spec_list = []
    spec_id_counter = 1
    
    for (src, prefix, v_lo, w, is_per_m), items in groups.items():
        primary = items[0]
        cct_map = {}
        for it in items:
            for cv in it['cctVariants']:
                c = cv['cct']
                if c not in cct_map:
                    cct_map[c] = cv['partNumber']
                    
        spec_id = f'SPEC-{src}-{spec_id_counter:02d}'
        spec_id_counter += 1
        
        spec_list.append({
            'specId': spec_id,
            'specName': prefix,
            'source': src,
            'primaryPartNumber': primary['partNumber'],
            'memberPartNumbers': [it['partNumber'] for it in items],
            'voltageV': v_lo,
            'voltageDisplay': primary['voltage']['display'],
            'power': primary['power'],
            'driveType': primary['driveType'],
            'status': primary['status'],
            'needsField': primary['needsField'],
            'arrangementMode': primary['arrangementMode'],
            'topology': primary['topology'],
            'cctOptions': sorted(list(cct_map.keys())),
            'cctPartMap': cct_map,
            'usedInRaw': primary.get('usedInRaw')
        })
        
    return spec_list

def build_families(led_specs, spec_groups):
    families = []
    
    # 1. GT 17 mm
    gt_specs = [s for s in led_specs if s['partNumber'] in ['IS-LB-0041-M01', 'IS-LB-0042-M01', 'IS-LB-0043-M01', 'IS-LB-0044-M01']]
    if gt_specs:
        families.append({
            'familyId': 'FAM-GT-17',
            'familyName': 'GT 17 mm Linear Family',
            'source': 'BOARD',
            'arrangementMode': 'MODULAR+CUT',
            'topology': 'parallel-add',
            'subparts': [
                {'lengthMm': 70, 'partNumber': 'IS-LB-0041', 'specId': 'IS-LB-0041-M01', 'voltageV': 39, 'wPerM': 45},
                {'lengthMm': 280, 'partNumber': 'IS-LB-0042', 'specId': 'IS-LB-0042-M01', 'voltageV': 39, 'wPerM': 45},
                {'lengthMm': 560, 'partNumber': 'IS-LB-0043', 'specId': 'IS-LB-0043-M01', 'voltageV': 39, 'wPerM': 45},
                {'lengthMm': 1120, 'partNumber': 'IS-LB-0044', 'specId': 'IS-LB-0044-M01', 'voltageV': 39, 'wPerM': 45}
            ]
        })
        
    # 2. TR-LLE 24 mm
    tr_specs = [s for s in led_specs if s['partNumber'] in ['IS-LB-0008', 'IS-LB-0009', 'IS-LB-0010', 'IS-LB-0011', 'IS-LB-0012', 'IS-LB-0013']]
    if tr_specs:
        families.append({
            'familyId': 'FAM-TR-LLE',
            'familyName': 'TR-LLE 24 mm Modular Family',
            'source': 'BOARD',
            'arrangementMode': 'MODULAR+CUT',
            'topology': 'parallel-add',
            'subparts': [
                {'lengthMm': 280, 'partNumber': 'IS-LB-0008/0009', 'specId': 'IS-LB-0008', 'voltageV': 36, 'wPerM': 45},
                {'lengthMm': 560, 'partNumber': 'IS-LB-0010/0011', 'specId': 'IS-LB-0010', 'voltageV': 36, 'wPerM': 45},
                {'lengthMm': 1120, 'partNumber': 'IS-LB-0012/0013', 'specId': 'IS-LB-0012', 'voltageV': 36, 'wPerM': 45}
            ]
        })
        
    # 3. AK FR4 Series
    ak_specs = [s for s in led_specs if s['partNumber'] in ['IS-LB-0031', 'IS-LB-0032', 'IS-LB-0033']]
    if ak_specs:
        families.append({
            'familyId': 'FAM-AK-FR4',
            'familyName': 'AK 17 mm FR4 Series Chain',
            'source': 'BOARD',
            'arrangementMode': 'MODULAR',
            'topology': 'series-add',
            'subparts': [
                {'lengthMm': 70, 'partNumber': 'IS-LB-0031', 'specId': 'IS-LB-0031', 'voltageV': 3, 'wPiece': 3, 'ratedMa': 1000},
                {'lengthMm': 560, 'partNumber': 'IS-LB-0032', 'specId': 'IS-LB-0032', 'voltageV': 24, 'wPiece': 25, 'ratedMa': 1041.7},
                {'lengthMm': 1120, 'partNumber': 'IS-LB-0033', 'specId': 'IS-LB-0033', 'voltageV': 48, 'wPiece': 50, 'ratedMa': 1041.7}
            ]
        })
        
    # 4. FH Targetline 20 mm
    fh_target = [s for s in led_specs if s['partNumber'] in ['IS-LB-0005-M01', 'IS-LB-0006-M01', 'IS-LB-0007-M01']]
    if fh_target:
        families.append({
            'familyId': 'FAM-FH-TARGETLINE',
            'familyName': 'FH Targetline 20 mm Cascade',
            'source': 'BOARD',
            'arrangementMode': 'MODULAR+CUT',
            'topology': 'parallel-add',
            'subparts': [
                {'lengthMm': 274, 'partNumber': 'IS-LB-0005', 'specId': 'IS-LB-0005-M01', 'voltageV': 21, 'wPiece': 12.2},
                {'lengthMm': 560, 'partNumber': 'IS-LB-0006', 'specId': 'IS-LB-0006-M01', 'voltageV': 21, 'wPiece': 24.8},
                {'lengthMm': 1120, 'partNumber': 'IS-LB-0007', 'specId': 'IS-LB-0007-M01', 'voltageV': 21, 'wPiece': 101.2}
            ]
        })
        
    return families

# ─────────────────────────────────────────────────────────────────────────────
# 4. MAIN BUILD PROCESS
# ─────────────────────────────────────────────────────────────────────────────

def main():
    leds_only = '--leds-only' in sys.argv
    print('Starting v4 Data Build Pipeline...' + (' (LEDs only)' if leds_only else ''))

    if leds_only:
        with open(os.path.join(DATA_DIR, 'profiles.json'), 'r', encoding='utf-8') as f:
            profiles = json.load(f)
        with open(os.path.join(DATA_DIR, 'drivers.json'), 'r', encoding='utf-8') as f:
            drivers = json.load(f)
        driver_issues = []
        print(f'Profiles: {len(profiles)} loaded from existing profiles.json.')
        print(f'Drivers: {len(drivers)} loaded from existing drivers.json.')
    else:
        profiles, prof_issues = parse_profiles()
        print(f'Profiles: {len(profiles)} parsed.')

        drivers, driver_issues = parse_drivers()
        print(f'Drivers: {len(drivers)} parsed.')

    leds, spec_groups, families, led_issues = parse_leds()
    print(f'LED Spec Rows: {len(leds)} parsed.')
    print(f'LED Spec Groups: {len(spec_groups)} groups.')
    print(f'LED Families: {len(families)} families.')

    ok_count = sum(1 for l in leds if l['status'] == 'ok')
    needs_power = sum(1 for l in leds if l['status'] == 'needs_data' and l['needsField'] == 'power')
    needs_voltage = sum(1 for l in leds if l['status'] == 'needs_data' and l['needsField'] == 'voltage')
    chip_count = sum(1 for l in leds if l['status'] == 'chip')

    print(f'Counts: ok={ok_count}, needs_power={needs_power}, needs_voltage={needs_voltage}, chip={chip_count}')

    if not leds_only:
        with open(os.path.join(DATA_DIR, 'profiles.json'), 'w', encoding='utf-8') as f:
            json.dump(profiles, f, indent=2)
        with open(os.path.join(PUBLIC_DIR, 'profiles.json'), 'w', encoding='utf-8') as f:
            json.dump(profiles, f, indent=2)

        with open(os.path.join(DATA_DIR, 'drivers.json'), 'w', encoding='utf-8') as f:
            json.dump(drivers, f, indent=2)
        with open(os.path.join(PUBLIC_DIR, 'drivers.json'), 'w', encoding='utf-8') as f:
            json.dump(drivers, f, indent=2)

    leds_payload = {
        'specs': leds,
        'specGroups': spec_groups,
        'families': families
    }
    with open(os.path.join(DATA_DIR, 'leds.json'), 'w', encoding='utf-8') as f:
        json.dump(leds_payload, f, indent=2)
    with open(os.path.join(PUBLIC_DIR, 'leds.json'), 'w', encoding='utf-8') as f:
        json.dump(leds_payload, f, indent=2)

    write_data_issues(leds, drivers, profiles, driver_issues)
    print('All data files and data_issues.md written successfully.')

def write_data_issues(leds, drivers, profiles, driver_issues):
    path = os.path.join(WORKSPACE_DIR, 'data_issues.md')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('# Light Forms LED Calculator (v4) Data Audit Report\n\n')
        f.write('This file documents all data validations, overrides, unconfirmed values, and conflicts parsed from the master sheets.\n\n')
        
        f.write('## 1. LED Specs Overview\n\n')
        f.write(f'- Total LED Spec Rows: **{len(leds)}**\n')
        ok_count = sum(1 for l in leds if l['status'] == 'ok')
        needs_power = sum(1 for l in leds if l['status'] == 'needs_data' and l['needsField'] == 'power')
        needs_voltage = sum(1 for l in leds if l['status'] == 'needs_data' and l['needsField'] == 'voltage')
        chip_count = sum(1 for l in leds if l['status'] == 'chip')
        f.write(f'- Status `ok`: **{ok_count}**\n')
        f.write(f'- Status `needs_data` (Power missing): **{needs_power}** (15 Bridgelux COBs IS-CB-0014..0028 + IS-LB-0040)\n')
        f.write(f'- Status `needs_data` (Voltage missing): **{needs_voltage}** (IS-LB-0039)\n')
        f.write(f'- Status `chip` (Excluded from linear runs): **{chip_count}** (IS-LC-0001)\n\n')
        
        f.write('### Needs Data Items (Editable in Inventory Setup):\n\n')
        f.write('| Part Number | Source | Issue | Description |\n')
        f.write('| :--- | :--- | :--- | :--- |\n')
        for l in leds:
            if l['status'] == 'needs_data':
                f.write(f"| `{l['partNumber']}` | {l['source']} | Missing {l['needsField']} | {l['name']} |\n")
        f.write('\n')
        
        f.write('## 2. COB Voltage Naming (supplier names preserved)\n\n')
        cobs = [l for l in leds if l['source'] == 'COB']
        name_voltage_re = re.compile(r'(?<![\d.A-Za-z])(\d+(?:\.\d+)?)\s*[Vv](?![A-Za-z0-9])')
        name_diffs = []
        for l in cobs:
            tokens = [float(m.group(1)) for m in name_voltage_re.finditer(l['name'])]
            if tokens and any(abs(t - l['voltage']['vLo']) > 1e-9 for t in tokens):
                name_diffs.append((l, tokens))
        f.write(
            f'- COB supplier names are kept exactly as supplied: **{len(cobs)}** rows '
            f'(no part-number, CCT or voltage text is rewritten).\n'
        )
        f.write(
            '- The master Voltage column is the electrical rating used for current and '
            'driver matching: **36 V** standard, **45.2 V** for `IS-CB-0068`.\n'
        )
        f.write(
            f'- Names whose printed voltage differs from the electrical rating: '
            f'**{len(name_diffs)}** rows. This is expected; the app shows the rating '
            'separately beside the name.\n'
        )
        if name_diffs:
            f.write('\n| Part Number | Name Voltage | Electrical Rating | Part Name |\n')
            f.write('| :--- | :--- | :--- | :--- |\n')
            for l, tokens in name_diffs:
                name_v = ', '.join(f'{format_voltage_value(t)}V' for t in tokens)
                f.write(
                    f"| `{l['partNumber']}` | {name_v} | {l['voltage']['display']} | {l['name']} |\n"
                )
        f.write('\n')

        f.write('### COB Operating Current Rule\n\n')
        operating_cobs = [l for l in cobs if l.get('operatingCurrent_mA')]
        f.write(
            f'`I_op = (W / V) x {COB_POWER_FACTOR} power factor`, kept exact (no 50 mA snapping). '
            f'The selected driver’s programming grid decides the final setpoint. '
            f'Applied to {len(operating_cobs)} COBs; stored as `operatingCurrent_mA` '
            f'(nameplate `ratedCurrent_mA` is unchanged). The same rule runs live in '
            f'`src/algorithm/arrangementEngine.ts` (`COB_POWER_FACTOR`).\n\n'
        )
        f.write('| Part Number | Nameplate W | Rated V | Rated mA | Operating mA |\n')
        f.write('| :--- | :--- | :--- | :--- | :--- |\n')
        for l in operating_cobs:
            w_piece = l['power']['wPiece']
            v_rated = l['voltage']['vLo']
            rated_ma = l.get('ratedCurrent_mA') or '-'
            f.write(
                f"| `{l['partNumber']}` | {w_piece:g} | {v_rated:g} | {rated_ma} | "
                f"{l['operatingCurrent_mA']} |\n"
            )
        f.write('\n')
        
        f.write('## 3. Cut Pitch Adjustments (String Pitch Multiple Rule)\n\n')
        for l in leds:
            for flag in l['flags']:
                if 'cut pitch' in flag.lower() or 'string pitch' in flag.lower():
                    f.write(f"- `{l['partNumber']}`: {flag}\n")
        f.write('\n')
        
        f.write('## 4. COB Luminaire Mappings (Used in)\n\n')
        f.write('Unmatched luminaires to be mapped in Inventory Setup:\n')
        f.write('- `RD1229`\n- `D110`\n- `MINGFA HEATSINK`\n\n')

        f.write('## 5. Driver Data Gaps & Flags\n\n')
        f.write(f'- Total drivers parsed: **{len(drivers)}**\n')
        missing_dims = [d for d in drivers if not d['sizeKnown']]
        missing_eff = [d for d in drivers if d['efficiency'] is None]
        two_ch = [d for d in drivers if d['isTwoChannel']]
        not_found = [d for d in drivers if 'NOT FOUND' in (d.get('dataSource') or '').upper()]
        f.write(f'- Missing physical dimensions: **{len(missing_dims)}**\n')
        f.write(f'- Missing efficiency: **{len(missing_eff)}**\n')
        f.write(f'- Two-channel drivers: **{len(two_ch)}**\n')
        f.write(f'- Rows with NOT FOUND source fields: **{len(not_found)}**\n\n')

        if driver_issues:
            f.write('### Excluded Driver Rows\n\n')
            for issue in driver_issues:
                f.write(f'- {issue}\n')
            f.write('\n')

        f.write('### Missing Dimensions\n\n')
        for d in missing_dims:
            f.write(f"- `{d['partNumber']}`: {d['driverName'] or '(unnamed)'}\n")
        f.write('\n')

        f.write('### Two-Channel Drivers\n\n')
        for d in two_ch:
            f.write(f"- `{d['partNumber']}`: {d['driverName']}\n")
        f.write('\n')

        f.write('### Driver Flags\n\n')
        for d in drivers:
            if d['flags']:
                f.write(f"- `{d['partNumber']}`: {'; '.join(d['flags'])}\n")
        f.write('\n')

        f.write('## 6. Profile Placement Inferences\n\n')
        inferred = [p for p in profiles if p.get('locationInferred')]
        f.write(f'- Profiles with no explicit placement: **{len(inferred)}**\n')
        for p in inferred:
            body = f", body/cutout {p.get('bodySpaceRaw')}" if p.get('bodySpace') else ''
            f.write(f"- `{p['name']}` ({p['category']}): {p['effectiveLocation']}{body}\n")
        f.write('\n')

if __name__ == '__main__':
    main()
