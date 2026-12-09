# Light Forms LED Calculator (v4) Data Audit Report

This file documents all data validations, overrides, unconfirmed values, and conflicts parsed from the master sheets.

## 1. LED Specs Overview

- Total LED Spec Rows: **182**
- Status `ok`: **164**
- Status `needs_data` (Power missing): **16** (15 Bridgelux COBs IS-CB-0014..0028 + IS-LB-0040)
- Status `needs_data` (Voltage missing): **1** (IS-LB-0039)
- Status `chip` (Excluded from linear runs): **1** (IS-LC-0001)

### Needs Data Items (Editable in Inventory Setup):

| Part Number | Source | Issue | Description |
| :--- | :--- | :--- | :--- |
| `IS-CB-0014` | COB | Missing power | Bridgelux 6mm les 127 |
| `IS-CB-0015` | COB | Missing power | Bridgelux 6mm les 130 |
| `IS-CB-0016` | COB | Missing power | Bridgelux 6mm les 135 |
| `IS-CB-0017` | COB | Missing power | Bridgelux 6mm les 140 |
| `IS-CB-0018` | COB | Missing power | Bridgelux 6mm les 150 |
| `IS-CB-0019` | COB | Missing power | Bridgelux 6mm les 927 |
| `IS-CB-0020` | COB | Missing power | Bridgelux 6mm les 930 |
| `IS-CB-0021` | COB | Missing power | Bridgelux 6mm les 935 |
| `IS-CB-0022` | COB | Missing power | Bridgelux 6mm les 940 |
| `IS-CB-0023` | COB | Missing power | Bridgelux 6mm les 950 |
| `IS-CB-0024` | COB | Missing power | Bridgelux 6mm les 827 |
| `IS-CB-0025` | COB | Missing power | Bridgelux 6mm les 830 |
| `IS-CB-0026` | COB | Missing power | Bridgelux 6mm les 835 |
| `IS-CB-0027` | COB | Missing power | Bridgelux 6mm les 840 |
| `IS-CB-0028` | COB | Missing power | Bridgelux 6mm les 850 |
| `IS-LB-0039` | BOARD | Missing voltage | 17x1000mm-MCPCB-CC-965-2835-0.5W |
| `IS-LB-0040` | BOARD | Missing power | AK-(24x279)mm-927-965-(38.4-40.9)V-AM-L279W24-C14s1pBN-92765 |

## 2. COB Voltage Naming (supplier names preserved)

- COB supplier names are kept exactly as supplied: **96** rows (no part-number, CCT or voltage text is rewritten).
- The master Voltage column is the electrical rating used for current and driver matching: **36 V** standard, **45.2 V** for `IS-CB-0068`.
- Names whose printed voltage differs from the electrical rating: **49** rows. This is expected; the app shows the rating separately beside the name.

| Part Number | Name Voltage | Electrical Rating | Part Name |
| :--- | :--- | :--- | :--- |
| `IS-CB-0001` | 33.3V | 36V | CR-CMB1306 pro9-6mm-927-21.6W-33.3V-3-CMB1306-0000-00PN0U0A27G |
| `IS-CB-0002` | 33.3V | 36V | CR-CMB1306 pro9-6mm-930-21.6W-33.3V-3-CMB1306-0000-00PN0U0A30G |
| `IS-CB-0003` | 33.3V | 36V | CR-CMB1306 pro9-6mm-935-21.6W-33.3V-3-CMB1306-0000-00PN0U0A35G |
| `IS-CB-0004` | 33.3V | 36V | CR-CMB1306 pro9-6mm-940-21.6W-33.3V-3-CMB1306-0000-00PN0U0A40G |
| `IS-CB-0005` | 33.3V | 36V | CR-CMB1306 pro9-6mm-950-21.6W-33.3V-3-CMB1306-0000-00PF0U0A50G |
| `IS-CB-0006` | 31.6V | 36V | XT-XOB06-6mm-127-10.4W-31.6V-2-XOB06952710X3321 |
| `IS-CB-0007` | 31.6V | 36V | XT-XOB06-6mm-130-10.4W-31.6V-2-XOB06953010X3321 |
| `IS-CB-0008` | 31.6V | 36V | XT-XOB06-6mm-135-10.4W-31.6V-2-XOB06953510X3321 |
| `IS-CB-0009` | 31.6V | 36V | XT-XOB06-6mm-140-10.4W-31.6V-2-XOB06954010X3321 |
| `IS-CB-0010` | 35V | 36V | XT-XOB06 Gen2-6mm-127-10.5W-35V-2-XOB06952710S3622 |
| `IS-CB-0011` | 35V | 36V | XT-XOB06 Gen2-6mm-130-10.5W-35V-2-XOB06953010S3622 |
| `IS-CB-0012` | 35V | 36V | XT-XOB06 Gen2-6mm-135-10.5W-35V-2-XOB06953510S3622 |
| `IS-CB-0013` | 35V | 36V | XT-XOB06 Gen2-6mm-140-10.5W-35V-2-XOB06954010S3622 |
| `IS-CB-0029` | 34V | 36V | CR-CMB1516 pro9-9mm-927-43.2W-34V-3-CMB1516-0000-00PN0U0A27G |
| `IS-CB-0030` | 34V | 36V | CR-CMB1516 pro9-9mm-930-43.2W-34V-3-CMB1516-0000-00PN0U0A30G |
| `IS-CB-0031` | 34V | 36V | CR-CMB1516 pro9-9mm-935-43.2W-34V-3-CMB1516-0000-00PN0U0A35G |
| `IS-CB-0032` | 34V | 36V | CR-CMB1516 pro9-9mm-940-43.2W-34V-3-CMB1516-0000-00PN0U0A40G |
| `IS-CB-0033` | 34V | 36V | XT-XOB09-9mm-127-18.8W-34V-2-XOB09952715X3621 |
| `IS-CB-0034` | 34V | 36V | XT-XOB09-9mm-130-18.8W-34V-2-XOB09953015X3621 |
| `IS-CB-0035` | 34V | 36V | XT-XOB09-9mm-135-18.8W-34V-2-XOB09953515X3621 |
| `IS-CB-0036` | 34V | 36V | XT-XOB09-9mm-140-18.8W-34V-2-XOB09954015X3621 |
| `IS-CB-0037` | 33.4V | 36V | XT-XOB09 Gen2-9mm-127-18W-33.4V-2-XOB09952715S3622 |
| `IS-CB-0038` | 33.4V | 36V | XT-XOB09 Gen2-9mm-130-18W-33.4V-2-XOB09953015S3622 |
| `IS-CB-0039` | 33.4V | 36V | XT-XOB09 Gen2-9mm-135-18W-33.4V-2-XOB09953515S3622 |
| `IS-CB-0040` | 33.4V | 36V | XT-XOB09 Gen2-9mm-140-18W-33.4V-2-XOB09954015S3622 |
| `IS-CB-0042` | 34V | 36V | XT-XOB14-14mm-127-40.8W-34V-2-XOB14952750X3621 |
| `IS-CB-0043` | 34V | 36V | XT-XOB14 V9-14mm-130-40.8W-34V-2-XOB14953050V3621 |
| `IS-CB-0044` | 34V | 36V | XT-XOB14-14mm-135-40.8W-34V-2-XOB14953550X3621 |
| `IS-CB-0045` | 34V | 36V | XT-XOB14-14mm-140-40.8W-34V-2-XOB14954050X3621 |
| `IS-CB-0052` | 34V | 36V | CR-CMB1516-9mm-927-40.8W-34V-3-CMB1516-0000-
000N0U0A27G |
| `IS-CB-0053` | 34V | 36V | CR-CMB1516-9mm-930-40.8W-34V-3-CMB1516-0000-
000N0U0A30G |
| `IS-CB-0054` | 34V | 36V | CR-CMB1516-9mm-935-40.8W-34V-3-CMB1516-0000-
000N0U0A35G |
| `IS-CB-0055` | 34V | 36V | CR-CMB1516-9mm-940-40.8W-34V-3-CMB1516-0000-
000N0U0A40G |
| `IS-CB-0056` | 35V | 36V | CR-CMA1516-9mm-927-37.8W-35V-3-CMA1516-0000-
000N0U0A27G |
| `IS-CB-0057` | 33.3V | 36V | CR-CMB1306-6mm-930-21.6W-33.3V-3-CMB1306-0000-
000F0U0A30G |
| `IS-CB-0058` | 34.4V | 36V | BX-Gen7 V10 Thrive-9.8mm-165-26W-34.4V-4-BXRE-65S1001-C-74 |
| `IS-CB-0059` | 35.4V | 36V | BX-Gen8 V4 HD-4.8mm-935-10W-35.4V-3-BXRH-35G0600-A-83 |
| `IS-CB-0060` | 35.4V | 36V | BX-Gen8 V6 HD-6.6mm-940-21.6W-35.4V-3-BXRH-40G1000-B-83 |
| `IS-CB-0061` | 35.4V | 36V | BX-Gen8 V6 HD-6.6mm-930-21.6W-35.4V-3-BXRH-30G1000-B-83 |
| `IS-CB-0062` | 34V | 36V | CR-CMB1825 Pro9-12mm-927-61.2W-34V-3-CMB1825-0000-00PN0U0A27G |
| `IS-CB-0063` | 34V | 36V | CR-CMB1825 Pro9-12mm-930-61.2W-34V-3-CMB1825-0000-00PN0U0A30G |
| `IS-CB-0064` | 34V | 36V | CR-CMB1825 Pro9-12mm-935-61.2W-34V-3-CMB1825-0000-00PN0U0A35G |
| `IS-CB-0065` | 34V | 36V | CR-CMB1825 Pro9-12mm-940-61.2W-34V-3-CMB1825-0000-00PN0U0A40G |
| `IS-CB-0066` | 34.4V | 36V | BX-Vesta Series RGBW Gen2-13mm-RGBW(W- 918-9100)-23W-34.4V-3-BXRV-D13-RGBW3000-B3 |
| `IS-CB-0067` | 33.7V | 36V | BX-Vesta Series Tunable White HD-6mm-927-965-13W-33.7V-3-BXRV-TR-2765G-06D0-A-3X |
| `IS-CB-0069` | 34V | 36V | CR-CMB1825 Pro9-12mm-127-61.2W-34V-2-CMB1825‑0000‑00PN0Z0A27H |
| `IS-CB-0070` | 34V | 36V | CR-CMB1825 Pro9-12mm-130-61.2W-34V-2-CMB1825‑0000‑00PN0Z0A30H |
| `IS-CB-0071` | 34V | 36V | CR-CMB1825 Pro9-12mm-135-61.2W-34V-2-CMB1825‑0000‑00PN0Z0A35H |
| `IS-CB-0072` | 34V | 36V | CR-CMB1825 Pro9-12mm-140-61.2W-34V-2-CMB1825‑0000‑00PN0Z0A40H |

### COB Operating Current Rule

`I_op = (W / V) x 0.85 power factor`, kept exact (no 50 mA snapping). The selected driver's programming grid decides the final setpoint. Applied to 81 COBs; stored as `operatingCurrent_mA` (nameplate `ratedCurrent_mA` is unchanged). The same rule runs live in `src/algorithm/arrangementEngine.ts` (`COB_POWER_FACTOR`).

| Part Number | Nameplate W | Rated V | Rated mA | Operating mA |
| :--- | :--- | :--- | :--- | :--- |
| `IS-CB-0001` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0002` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0003` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0004` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0005` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0006` | 10.4 | 36 | 289 | 245.56 |
| `IS-CB-0007` | 10.4 | 36 | 289 | 245.56 |
| `IS-CB-0008` | 10.4 | 36 | 289 | 245.56 |
| `IS-CB-0009` | 10.4 | 36 | 289 | 245.56 |
| `IS-CB-0010` | 10.5 | 36 | 292 | 247.92 |
| `IS-CB-0011` | 10.5 | 36 | 292 | 247.92 |
| `IS-CB-0012` | 10.5 | 36 | 292 | 247.92 |
| `IS-CB-0013` | 10.5 | 36 | 292 | 247.92 |
| `IS-CB-0029` | 43.2 | 36 | 1200 | 1020 |
| `IS-CB-0030` | 43.2 | 36 | 1200 | 1020 |
| `IS-CB-0031` | 43.2 | 36 | 1200 | 1020 |
| `IS-CB-0032` | 43.2 | 36 | 1200 | 1020 |
| `IS-CB-0033` | 18.8 | 36 | 522 | 443.89 |
| `IS-CB-0034` | 18.8 | 36 | 522 | 443.89 |
| `IS-CB-0035` | 18.8 | 36 | 522 | 443.89 |
| `IS-CB-0036` | 18.8 | 36 | 522 | 443.89 |
| `IS-CB-0037` | 18 | 36 | 500 | 425 |
| `IS-CB-0038` | 18 | 36 | 500 | 425 |
| `IS-CB-0039` | 18 | 36 | 500 | 425 |
| `IS-CB-0040` | 18 | 36 | 500 | 425 |
| `IS-CB-0041` | 26.6 | 36 | 739 | 628.06 |
| `IS-CB-0042` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0043` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0044` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0045` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0046` | 38 | 36 | 1056 | 897.22 |
| `IS-CB-0047` | 38 | 36 | 1056 | 897.22 |
| `IS-CB-0048` | 38 | 36 | 1056 | 897.22 |
| `IS-CB-0049` | 22 | 36 | 611 | 519.44 |
| `IS-CB-0050` | 22 | 36 | 611 | 519.44 |
| `IS-CB-0051` | 22 | 36 | 611 | 519.44 |
| `IS-CB-0052` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0053` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0054` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0055` | 40.8 | 36 | 1133 | 963.33 |
| `IS-CB-0056` | 37.8 | 36 | 1050 | 892.5 |
| `IS-CB-0057` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0058` | 26 | 36 | 722 | 613.89 |
| `IS-CB-0059` | 10 | 36 | 278 | 236.11 |
| `IS-CB-0060` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0061` | 21.6 | 36 | 600 | 510 |
| `IS-CB-0062` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0063` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0064` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0065` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0066` | 23 | 36 | 639 | 543.06 |
| `IS-CB-0067` | 13 | 36 | 361 | 306.94 |
| `IS-CB-0068` | 15.5 | 45.2 | 343 | 291.48 |
| `IS-CB-0069` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0070` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0071` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0072` | 61.2 | 36 | 1700 | 1445 |
| `IS-CB-0073` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0074` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0075` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0076` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0077` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0078` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0079` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0080` | 39.6 | 36 | 1100 | 935 |
| `IS-CB-0081` | 18 | 36 | 500 | 425 |
| `IS-CB-0082` | 18 | 36 | 500 | 425 |
| `IS-CB-0083` | 18 | 36 | 500 | 425 |
| `IS-CB-0084` | 18 | 36 | 500 | 425 |
| `IS-CB-0085` | 18 | 36 | 500 | 425 |
| `IS-CB-0086` | 18 | 36 | 500 | 425 |
| `IS-CB-0087` | 18 | 36 | 500 | 425 |
| `IS-CB-0088` | 18 | 36 | 500 | 425 |
| `IS-CB-0089` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0090` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0091` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0092` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0093` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0094` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0095` | 10.8 | 36 | 300 | 255 |
| `IS-CB-0096` | 10.8 | 36 | 300 | 255 |

## 3. Cut Pitch Adjustments (String Pitch Multiple Rule)

- `IS-LS-0039`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0040`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0041`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0042`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0043`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0044`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0045`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0046`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0047`: No cut pitch in sheet (cutting blocked)
- `IS-LS-0048`: No cut pitch in sheet (cutting blocked)
- `IS-LB-0016-M01`: Sheet cut pitch 50.0mm is not a multiple of 100.0mm string pitch, using 100.0mm
- `IS-LB-0018-M01`: Sheet cut pitch 50.0mm is not a multiple of 125.0mm string pitch, using 125.0mm
- `IS-LB-0019-M01`: Sheet cut pitch 50.0mm is not a multiple of 125.0mm string pitch, using 125.0mm
- `IS-LB-0020-M01`: Sheet cut pitch 50.0mm is not a multiple of 125.0mm string pitch, using 125.0mm

## 4. COB Luminaire Mappings (Used in)

Unmatched luminaires to be mapped in Inventory Setup:
- `RD1229`
- `D110`
- `MINGFA HEATSINK`

## 5. Driver Data Gaps & Flags

- Total drivers parsed: **176**
- Missing physical dimensions: **0**
- Missing efficiency: **41**
- Two-channel drivers: **1**
- Rows with NOT FOUND source fields: **48**

### Missing Dimensions


### Two-Channel Drivers

- `DR-DA-0012`: OS/OTi DALI 160-220-240-24 2CH DT6-8 G3/DALI-TW-CV-SELV/160W/24V/6.66A/SOP/02

### Driver Flags

- `DR-AN-0005`: Fixed-current driver (±5% tolerance required)
- `DR-DA-0012`: 2-Channel driver (sheet values represent total rated power/current across both channels)
- `DR-DA-0061`: Fixed-current driver (±5% tolerance required)
- `DR-DA-0075`: Fixed-current driver (±5% tolerance required)
- `DR-ND-0010`: DR-ND-0010: Typo in driver name (31250mA vs 3125mA in CURRENT MAX). Using column value 3125mA.
- `DR-ND-0042`: Fixed-current driver (±5% tolerance required)
- `DR-ND-0043`: Fixed-current driver (±5% tolerance required)
- `DR-ND-0060`: Fixed-current driver (±5% tolerance required)
- `DR-ND-0061`: Fixed-current driver (±5% tolerance required)
- `DR-PS-0015`: DR-PS-0015: Labelled 'Constant Current' in sheet, but has fixed 48V output. Classified as Constant Voltage.
- `DR-TC-0004`: Fixed-current driver (±5% tolerance required)

## 6. Profile Placement Inferences

- Profiles with no explicit placement: **33**
- `Pyxis 110` (Downlights): Remote, body/cutout 68x68
- `Pavo 80 IP65` (Downlights): Remote, body/cutout 67x67
- `Indus 155` (Downlights): Remote, body/cutout 98x98
- `Nova Medium 62 Suspended` (Pendant): Remote, body/cutout 39x28x90
- `Nova Medium 62 Track` (Track spot): Remote, body/cutout 39x28x90
- `Nova Micro 35 Track` (Track spot): Remote
- `Nova Mini 45 Track` (Track spot): Remote
- `Nova Mini 45 Track Pendent` (Track spot): Remote
- `Nova Micro 35 Track Pendent` (Track spot): Remote
- `Cosmo 100 Track Fixed` (Track spot): Remote
- `Cosmo 100 Track Pendent` (Track spot): Remote
- `Moonfull 107` (Downlights): Remote, body/cutout 67x67
- `Moonfull 159` (Downlights): Remote, body/cutout 100x100
- `Orion 92 Surface` (Downlights): Remote, body/cutout 55x55x22
- `Orion 137 Surface` (Downlights): Remote, body/cutout 80x80x29
- `Orion 196 Surface` (Downlights): Remote, body/cutout 120x120x40
- `Nova Midi 55 Track` (Track spot): Remote
- `Nova Midi 55 Twin Track` (Track spot): Remote
- `Nova Large 91 Track` (Track spot): Remote, body/cutout 33x33x42
- `Nova Micro 35 Twin Track` (Track spot): Remote
- `Nova Mini 45 Twin Track` (Track spot): Remote
- `Nova Small 50 Track` (Track spot): Remote, body/cutout 15x36x80
- `Nova Medium 62 Surface` (Downlights): Remote, body/cutout 39x28x90
- `Ara Cylinder 84 Surface` (Downlights): Remote, body/cutout 40x40x60
- `Ara Cylinder 84 Suspended` (Downlights): Remote, body/cutout 40x40x60
- `Lupus BeamSpot 114` (Track spot): Remote
- `Lupus BeamSpot 228` (Track spot): Remote
- `Lupus GlowLine 300` (Track spot): Remote
- `Lupus GlowLine 600` (Track spot): Remote
- `Lupus GlowLine 900` (Track spot): Remote
- `Tincan 114 Suspended` (Pendant): Remote, body/cutout 53x53x60
- `TIncan 114 Rod Suspended` (Pendant): Remote, body/cutout 53x53x60
- `Tincan 114 surface` (Pendant): Remote, body/cutout 53x53x60

