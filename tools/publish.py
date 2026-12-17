"""Put the accounts workbook on the website, locked.

    python3 tools/publish.py                 # read docs/Akurati accounts.xlsx, lock it into data/
    python3 tools/publish.py --check         # only read the workbook and say what it found
    python3 tools/publish.py --new-password  # make a new password and lock everything again with it

The workbook is the master: change it (in Excel or NeatOffice, and save), then publish. The site only shows it;
the gold rate and the markup can be tried out on the page, but nothing typed there is saved.

docs/ and tools/password.txt are git-ignored: this repo is public, so only the locked files are committed:
data/site.enc.json (all the figures) and data/img/*.bin (each picture, locked on its own so a phone only fetches
the ones it shows). Lock: AES-256-GCM, key from the password with PBKDF2-SHA256; assets/app.js unlocks it.
The password is read from tools/password.txt, else AKURATI_PASSWORD, else asked for.

The script reads the values the spreadsheet program saved with the file, so the workbook must have been saved by
Excel or NeatOffice after its last change (a file written by a script has no results until then).
"""
import base64, datetime as dt, getpass, hashlib, hmac, io, json, os, re, secrets, sys, warnings
from pathlib import Path
from urllib.parse import unquote

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from openpyxl import load_workbook
from PIL import Image

HERE = Path(__file__).resolve().parent
SITE = HERE.parent
WORKBOOK = SITE / 'docs' / 'Akurati accounts.xlsx'
PASSWORD, LOCKED, IMGDIR = HERE / 'password.txt', SITE / 'data' / 'site.enc.json', SITE / 'data' / 'img'
ITERATIONS = 600_000                     # stored in the file; app.js reads it from there
THUMB, FULL = 520, 1600                  # longest side, in pixels


# ---------------------------------------------------------------- password and lock
def derive(password, salt, iterations):
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iterations).derive(password.encode())


def get_password():
    if PASSWORD.exists():
        return PASSWORD.read_text().strip()
    pw = os.environ.get('AKURATI_PASSWORD') or getpass.getpass('Website password: ')
    PASSWORD.write_text(pw + '\n')
    return pw


def new_password():
    abc = 'abcdefghjkmnpqrstuvwxyz23456789'     # no 0/o, 1/l/i
    return '-'.join(''.join(secrets.choice(abc) for _ in range(4)) for _ in range(4))


def the_key(password):
    """Keep the salt of the last publish while the password is the same, so unchanged pictures keep their files."""
    if LOCKED.exists():
        f = json.loads(LOCKED.read_text())
        salt, it = base64.b64decode(f['salt']), f['iter']
        k = derive(password, salt, it)
        try:
            AESGCM(k).decrypt(base64.b64decode(f['iv']), base64.b64decode(f['data']), None)
            return k, salt, it
        except Exception:
            pass                                 # a new password: lock everything again
    salt = secrets.token_bytes(16)
    for old in IMGDIR.glob('*.bin'):
        old.unlink()
    return derive(password, salt, ITERATIONS), salt, ITERATIONS


class Pictures:
    """Each picture as data/img/<name>.bin: 12-byte IV + AES-GCM of a JPEG. The name is an HMAC of the JPEG under
    the key, so it says nothing about the picture and stays the same while the picture and the password do."""
    def __init__(self, key):
        self.key, self.used, self.made = key, set(), 0
        IMGDIR.mkdir(parents=True, exist_ok=True)

    def add(self, src, side):
        im = Image.open(src if isinstance(src, (str, Path)) else io.BytesIO(src)).convert('RGB')
        im.thumbnail((side, side), Image.LANCZOS)
        buf = io.BytesIO(); im.save(buf, 'JPEG', quality=80, optimize=True, progressive=True)
        jpg = buf.getvalue()
        name = hmac.new(self.key, jpg, hashlib.sha256).hexdigest()[:24]
        out = IMGDIR / f'{name}.bin'
        if not out.exists():
            iv = secrets.token_bytes(12)
            out.write_bytes(iv + AESGCM(self.key).encrypt(iv, jpg, None)); self.made += 1
        self.used.add(name)
        return name

    def tidy(self):
        gone = [p for p in IMGDIR.glob('*.bin') if p.stem not in self.used]
        for p in gone:
            p.unlink()
        return len(gone)


# ---------------------------------------------------------------- reading cells
def indian(n):
    s = str(int(round(abs(n)))); head, tail = s[:-3], s[-3:]
    while len(head) > 2:
        tail = head[-2:] + ',' + tail; head = head[:-2]
    return ('-' if n < 0 and round(n) else '') + (head + ',' + tail if head else tail)


def show(cell):
    """The cell as the workbook shows it, roughly: ₹ with Indian commas, %, grams, carats, dates."""
    v, nf = cell.value, cell.number_format or ''
    if v is None or v == '':
        return ''
    if isinstance(v, (dt.datetime, dt.date)):
        return f'{v.day} {v:%b %Y}'
    if isinstance(v, bool):
        return 'Yes' if v else 'No'
    if isinstance(v, (int, float)):
        if '₹' in nf:
            return ('-₹' if v < 0 and round(v) else '₹') + indian(abs(v))
        if '%' in nf:
            d = len(nf.split('.')[1].split('%')[0]) if '.' in nf else 0
            return f'{v * 100:.{d}f}%'
        if '×' in nf:
            return f'×{v:.2f}'
        m = re.match(r'0\.(0+)', nf)
        unit = ' g' if '"g"' in nf else ' ct' if '"ct"' in nf else ''
        if m:
            return f'{v:.{len(m.group(1))}f}{unit}'
        return f'{v:g}{unit}'
    return str(v).strip()


def val(v):
    return None if v == '' else v


def note_of(cell):
    if not cell.comment:
        return ''
    return re.sub(r'^\s*[^:\n]{1,30}:\s*\n', '', cell.comment.text).strip()   # Excel puts the author on line 1


def find_row(ws, first, limit=40):
    for r in range(1, limit):
        if str(ws.cell(r, 1).value or '').strip() == first:
            return r
    sys.exit(f"{ws.title}: no header row starting with '{first}'")


def columns(ws, hr):
    """The table's headings, from column A up to the first empty one (a box beside the table is not part of it)."""
    out = {}
    for c in range(1, ws.max_column + 1):
        h = ws.cell(hr, c).value
        if h is None or str(h).strip() == '':
            break
        out[str(h).strip()] = c
    return out


def col(cols, start):
    if start in cols:                            # an exact heading first ('Making ₹' is not 'Making ₹ per gram')
        return cols[start]
    for h, c in cols.items():
        if h.startswith(start):
            return c
    sys.exit(f"no column starting with '{start}' (headers: {list(cols)})")


def merged_end(ws, r, c):
    for rng in ws.merged_cells.ranges:
        if rng.min_row == r and rng.min_col == c:
            return rng.max_row
    return r


def is_yellow(cell):
    try:
        return cell.fill.fill_type == 'solid' and str(cell.fill.fgColor.rgb).upper().endswith('FFFF00')
    except Exception:
        return False


def summary(ws, row):
    """Pairs of label + figure along a row, as in the boxes at the top of Vendor & gold and Sales."""
    out, label = [], None
    for c in range(1, ws.max_column + 1):
        v = ws.cell(row, c).value
        if isinstance(v, str) and v.strip():
            label = v.strip()
        elif isinstance(v, (int, float)) and label:
            out.append([label, show(ws.cell(row, c))]); label = None
    return out


def link_path(cell):
    if not cell.hyperlink or not cell.hyperlink.target:
        return None
    p = (WORKBOOK.parent / unquote(cell.hyperlink.target)).resolve()
    return p if p.exists() else None


# ---------------------------------------------------------------- the sheets
def settings(wb):
    def cell(name):
        sheet, ref = next(iter(wb.defined_names[name].destinations))
        return wb[sheet][ref.replace('$', '')]
    rate = cell('TodayRate'); ws = rate.parent
    day = next((ws.cell(rate.row, c).value for c in range(rate.column + 1, rate.column + 6)
                if isinstance(ws.cell(rate.row, c).value, (dt.date, dt.datetime))), None)
    return {'rate995': rate.value, 'rate_date': day.date().isoformat() if isinstance(day, dt.datetime) else (day and day.isoformat()),
            'markup': cell('Markup').value, 'registered': str(cell('Registered').value).strip().lower() == 'yes',
            'gst': cell('GSTRate').value}


def products(wb, pics):
    ws = wb['Products']; hr = find_row(ws, 'Product ID'); C = columns(ws, hr)
    k = {key: col(C, start) for key, start in (
        ('id', 'Product ID'), ('name', 'Name'), ('desc', 'Description'), ('img', 'Photo'), ('status', 'Status'),
        ('gross', 'Weight of piece'), ('net', 'Gold weight'), ('touch', 'Gold % charged'), ('pure', 'Pure gold used'),
        ('bar', 'Pure gold rate paid'), ('rate_g', '₹ per gram of this gold'), ('what', 'Diamonds'), ('count', 'How many'),
        ('ct', 'Carats'), ('rate', '₹ per carat'), ('amount', 'Cost ₹'), ('labour_g', 'Making ₹ per gram'),
        ('cad', 'Design (CAD)'), ('igi', 'Certificate'), ('courier', 'Courier'), ('other', 'Hallmark'), ('gold', 'Gold ₹'),
        ('dia', 'Diamonds ₹'), ('labour', 'Making ₹'), ('others', 'Other charges'), ('cost', 'TOTAL COST'))}
    images = {(im.anchor._from.row + 1, im.anchor._from.col + 1): im for im in ws._images}
    out, r = [], hr + 1
    while r <= ws.max_row:
        pid = ws.cell(r, k['id']).value
        if not pid:
            r += 1; continue
        end = merged_end(ws, r, k['id'])
        g = lambda key, row=r: val(ws.cell(row, k[key]).value)
        p = {key: g(key) for key in ('id', 'name', 'desc', 'status', 'gross', 'net', 'touch', 'pure', 'bar', 'rate_g',
                                    'labour_g', 'cad', 'igi', 'courier', 'other', 'gold', 'dia', 'labour', 'others', 'cost')}
        p['id'] = str(p['id']).strip()
        p['stones'] = []
        for rr in range(r, end + 1):
            s = {key: g(key, rr) for key in ('what', 'count', 'ct', 'rate', 'amount')}
            if any(s[x] is not None for x in ('count', 'ct', 'rate', 'amount')) or (s['what'] and rr < end):
                s['billed'] = rr == end and end > r
                p['stones'].append(s)
        p['notes'] = {key: note_of(ws.cell(r, k[key])) for key in ('bar', 'labour_g', 'cad', 'igi', 'courier', 'touch')
                      if note_of(ws.cell(r, k[key]))}
        big = next(iter(sorted((WORKBOOK.parent / 'photos').glob(f"{p['id']}.*"))), None)
        im = images.get((r, k['img']))
        if big or im:                            # Excel shrinks the photo in the cell: use docs/photos/<Product ID>.jpg if kept
            p['img'] = pics.add(big or im._data(), FULL)
        if p['gross'] is not None and not isinstance(p['cost'], (int, float)):
            sys.exit(f"{p['id']}: no cost price saved in the workbook. Open it in Excel or NeatOffice, save, and publish again.")
        out.append(p)
        r = end + 1
    return out


def table(ws, first, pics, skip=()):
    """A sheet's table as the page shows it: headings, then rows of cells with the text as the workbook shows it."""
    hr = find_row(ws, first); C = columns(ws, hr)
    keep = [(h, c) for h, c in C.items() if h not in skip and not ws.column_dimensions[ws.cell(hr, c).column_letter].hidden]
    rows, blank = [], 0
    for r in range(hr + 1, ws.max_row + 1):
        cells = []
        for h, c in keep:
            cell = ws.cell(r, c); x = {'t': show(cell)}
            if isinstance(cell.value, (int, float)):
                x['n'] = 1
            if is_yellow(cell):
                x['fill'] = 1
            path = link_path(cell)
            if path:
                x['img'] = pics.add(path, FULL)
            cells.append(x)
        if any(x['t'] for x in cells):
            rows.append(cells); blank = 0
        else:
            blank += 1
            if blank > 40:
                break
    return {'head': [h for h, _ in keep], 'notes': [note_of(ws.cell(hr, c)) for _, c in keep], 'rows': rows}


def check_box(ws):
    for row in ws.iter_rows():
        for cell in row:
            if cell.value == 'Check against the Products sheet':
                out, r = [], cell.row + 1
                while ws.cell(r, cell.column).value:
                    out.append([str(ws.cell(r, cell.column).value), show(ws.cell(r, cell.column + 1))]); r += 1
                return {'title': cell.value, 'rows': out}
    return None


def pictures(ws, pics):
    hr = find_row(ws, 'Date'); C = columns(ws, hr)
    k = {key: col(C, s) for key, s in (('date', 'Date'), ('product', 'Product'), ('what', 'What'), ('by', 'Sent by'),
                                         ('pic', 'Picture'), ('full', 'Full size'), ('note', 'Note'))}
    embedded = {im.anchor._from.row + 1: im for im in ws._images}
    out = []
    for r in range(hr + 1, ws.max_row + 1):
        if not ws.cell(r, k['product']).value:
            continue
        src = link_path(ws.cell(r, k['full'])) or (embedded[r]._data() if r in embedded else None)
        if src is None:
            print(f'Pictures row {r}: no picture found, left out'); continue
        out.append({'date': show(ws.cell(r, k['date'])), 'product': str(ws.cell(r, k['product']).value).strip(),
                    'what': show(ws.cell(r, k['what'])), 'by': show(ws.cell(r, k['by'])), 'note': show(ws.cell(r, k['note'])),
                    'thumb': pics.add(src, THUMB), 'full': pics.add(src, FULL)})
    return out


def info(ws):
    """Sections of the info sheet: a title row (merged across), then its rows; a bold row is a table heading."""
    sections, wide = [], {rng.min_row for rng in ws.merged_cells.ranges if rng.min_col == 1 and rng.max_col >= 4}
    for r in range(2, ws.max_row + 1):
        a = ws.cell(r, 1)
        if a.value and r in wide:
            sections.append({'title': str(a.value), 'rows': []}); continue
        cells = [show(ws.cell(r, c)) for c in range(1, 7)]
        if not any(cells) or not sections:
            continue
        while cells and not cells[-1]:
            cells.pop()
        bold = all(ws.cell(r, c + 1).font.b for c, t in enumerate(cells) if t)
        sections[-1]['rows'].append({'cells': cells, 'head': bool(bold)})
    return sections


def read(key):
    if not WORKBOOK.exists():
        sys.exit(f'{WORKBOOK} not found')
    lock = WORKBOOK.parent / f'.~lock.{WORKBOOK.name}#'
    if lock.exists() or (WORKBOOK.parent / f'~${WORKBOOK.name}').exists():
        print('Note: the workbook is open in a spreadsheet program; unsaved changes there are not published.')
    warnings.filterwarnings('ignore', message='Data Validation extension')   # Excel's dropdowns: not needed here
    wb = load_workbook(WORKBOOK, data_only=True)
    pics = Pictures(key)
    data = {'v': 2, 'published': dt.date.today().isoformat(),
            'saved': dt.datetime.fromtimestamp(WORKBOOK.stat().st_mtime).strftime('%d %b %Y, %H:%M'),
            'settings': settings(wb), 'products': products(wb, pics)}
    V, S = wb['Vendor & gold'], wb['Sales']
    data['vendor'] = {'summary': summary(V, 2), 'table': table(V, 'Date', pics), 'check': check_box(V)}
    data['sales'] = {'summary': summary(S, 2), 'table': table(S, 'Sale no.', pics, skip=('row',))}
    data['pictures'] = pictures(wb['Pictures'], pics)
    data['info'] = info(wb['Gold & diamond info'])
    return data, pics


def main():
    if '--new-password' in sys.argv:
        PASSWORD.write_text(new_password() + '\n')
        print('new password saved in', PASSWORD)
    password = get_password()
    if '--check' in sys.argv:
        key, made = secrets.token_bytes(32), Path(os.environ.get('TEMP', '/tmp')) / 'akurati-check'
        global IMGDIR
        IMGDIR = made
        data, _ = read(key)
        s = data['settings']
        print(f"rate ₹{s['rate995']} on {s['rate_date']}, markup {s['markup']}, registered {s['registered']}")
        for p in data['products']:
            print(f"  {p['id']:10} {p['name']:18} {p['status'] or '':13} cost {p['cost']}")
        print(f"vendor rows {len(data['vendor']['table']['rows'])}, {data['vendor']['summary']}")
        print(f"sales rows {len(data['sales']['table']['rows'])}, pictures {len(data['pictures'])}, info sections {len(data['info'])}")
        return
    key, salt, it = the_key(password)
    data, pics = read(key)
    iv = secrets.token_bytes(12)
    blob = AESGCM(key).encrypt(iv, json.dumps(data, ensure_ascii=False).encode(), None)
    b64 = lambda x: base64.b64encode(x).decode()
    LOCKED.write_text(json.dumps({'v': 2, 'kdf': 'PBKDF2-SHA256', 'iter': it, 'salt': b64(salt), 'iv': b64(iv), 'data': b64(blob)}))
    gone = pics.tidy()
    print(f"locked {len(data['products'])} products, {len(data['vendor']['table']['rows'])} vendor rows, "
          f"{len(data['sales']['table']['rows'])} sales, {len(data['pictures'])} pictures -> {LOCKED.relative_to(SITE)} "
          f"({LOCKED.stat().st_size // 1024} KB); pictures: {len(pics.used)} files, {pics.made} new, {gone} removed")


if __name__ == '__main__':
    main()
