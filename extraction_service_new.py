

import json
import os
import re
import urllib.error
import urllib.request
import time
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Optional, Dict
from dataclasses import dataclass
from enum import Enum

import fitz
from doctr.io import DocumentFile
from doctr.models import ocr_predictor
import pyodbc


MODEL_NAME = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")
MODEL_FALLBACK = os.getenv("OLLAMA_MODEL_FALLBACK", "qwen2.5:3b")
OLLAMA_HOST = os.getenv("OLLAMA_HOST", "192.168.100.124")
OLLAMA_PORT = os.getenv("OLLAMA_PORT", "11434")
OLLAMA_URL = os.getenv("OLLAMA_URL", f"http://{OLLAMA_HOST}:{OLLAMA_PORT}/api/generate")
OLLAMA_FALLBACK_HOST = os.getenv("OLLAMA_FALLBACK_HOST", "127.0.0.1")
OLLAMA_FALLBACK_URL = os.getenv("OLLAMA_FALLBACK_URL", f"http://{OLLAMA_FALLBACK_HOST}:{OLLAMA_PORT}/api/generate")
OUTPUT_FOLDER = Path("results_app")

OUTPUT_FOLDER.mkdir(exist_ok=True)


SQL_CONFIG = {
    'driver': '{ODBC Driver 17 for SQL Server}',
    'server': 'localhost\\SQLEXPRESS',
    'database': 'Alembico',
    'uid': 'sa',
    'pwd': 'Talha116',
}

EXPECTED_KEYS = [
    "Type",
    "ReportDate",
    "ReferringMD",
    "SourceHospitalName",
    "SourceHospitalAddress",
    "PatientName",
    "PatientDOB",
    "HealthCardNumber",
    "Gender",
    "AccessionNumber",
    "PatientMD",
    "Priority",
    "PatientAddress",
]



class DocumentStatus(str, Enum):
    QUEUED = "Queued"
    PROCESSING = "Processing"
    COMPLETED = "Completed"
    FAILED = "Failed"


class DocumentType(str, Enum):
    REFERRAL = "Referral"
    REPORT = "Report"
    TBD = "TBD"



def get_connection():
    """Create connection to SQL Server"""
    conn_str = (
        f"Driver={SQL_CONFIG['driver']};"
        f"Server={SQL_CONFIG['server']};"
        f"Database={SQL_CONFIG['database']};"
        f"UID={SQL_CONFIG['uid']};"
        f"PWD={SQL_CONFIG['pwd']};"
        f"TrustServerCertificate=yes;"
    )
    return pyodbc.connect(conn_str)



def extract_ocr_text(pdf_path: Path, dpi: int = 300) -> str:
    """Extract text from PDF using doctr OCR (first page only for speed)"""
    try:
        doc = fitz.open(pdf_path)

        if len(doc) == 0:
            return ""

        with tempfile.TemporaryDirectory(prefix="doctr_pages_") as tmp_dir:
            image_paths = []
            # Only process first page to reduce OCR time
            page = doc[0]
            img_path = Path(tmp_dir) / "page_0.png"
            page.get_pixmap(dpi=dpi).save(str(img_path))
            image_paths.append(str(img_path))

            predictor = ocr_predictor(pretrained=True)
            doctr_doc = DocumentFile.from_images(image_paths)
            result = predictor(doctr_doc).export()

        lines = []
        for page in result.get("pages", []):
            for block in page.get("blocks", []):
                for line in block.get("lines", []):
                    words = [w.get("value", "") for w in line.get("words", [])]
                    joined = " ".join(w for w in words if w).strip()
                    if joined:
                        lines.append(joined)

        return "\n".join(lines)
    except Exception as e:
        raise Exception(f"OCR extraction failed: {e}")



def call_ollama(prompt: str, retries: int = 3, timeout: int = 60) -> str:
    """Call Ollama with retries and model fallback."""

    def _call_model(model_name: str, ollama_url: str) -> str:
        payload = {
            "model": model_name,
            "prompt": prompt,
            "context": [],
            "stream": False,
            "keep_alive": "0s",
            "options": {
                "temperature": 0,
                "num_predict": 1200,
                "num_ctx": 32000,
            },
        }

        last_exc = None
        for attempt in range(1, retries + 1):
            try:
                req = urllib.request.Request(
                    ollama_url,
                    data=json.dumps(payload).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    body = resp.read().decode("utf-8")

                parsed = json.loads(body)
                return parsed.get("response", "")

            except urllib.error.URLError as e:
                last_exc = e
                if attempt == retries:
                    raise RuntimeError(f"Failed to reach Ollama at {ollama_url}: {e}") from e
                time.sleep(2 ** (attempt - 1))
            except json.JSONDecodeError as e:
                raise RuntimeError(f"Ollama returned non-JSON: {e}") from e
            except Exception as e:
                last_exc = e
                if attempt == retries:
                    raise
                time.sleep(2 ** (attempt - 1))

        if last_exc:
            raise last_exc
        return ""

    models_to_try = [MODEL_NAME]
    if MODEL_FALLBACK and MODEL_FALLBACK != MODEL_NAME:
        models_to_try.append(MODEL_FALLBACK)

    urls_to_try = [OLLAMA_URL]
    if OLLAMA_FALLBACK_URL and OLLAMA_FALLBACK_URL != OLLAMA_URL:
        urls_to_try.append(OLLAMA_FALLBACK_URL)

    last_error = None
    for ollama_url in urls_to_try:
        for model_name in models_to_try:
            try:
                return _call_model(model_name, ollama_url)
            except Exception as e:
                last_error = e
                print(f"[WARN] Ollama call failed: url={ollama_url} model={model_name} -> {e}")

    if last_error:
        raise last_error
    return ""


def build_prompt(ocr_text: str) -> str:
    """Build extraction prompt based on AIReferral.py"""
    return f"""
Treat this as a completely independent single document extraction.
Ignore any prior documents and prior responses.

Extract structured fields from OCR text of a medical form.

Return ONLY valid JSON. No explanation.

Output format:
{{
  "Type": "What type of form: Report, Referral or other",
  "ReportDate": "Report date as MM/DD/YYYY or other date formats",
  "ReferringMD": "Requesting or ordering or referring physician full name, who is sending the form or pdf NOT the one addressed to",
  "SourceHospitalName": "Clinic or hospital name from header",
  "SourceHospitalAddress": "Location of source hospital or ReferringMD address if stated",
  "PatientName": "Patient first name then last name",
  "PatientDOB": "Patient date of birth as MM/DD/YYYY",
  "HealthCardNumber": "Health card or OHIP number or HCN number or PHN number or HIN number",
  "Gender": "Patient gender M/F or from inference",
  "AccessionNumber": "Accession or encounter number if present else empty",
  "PatientMD": "Primary care physician of patient if stated else empty",
  "Priority": "Priority level (Urgent/Routine) if stated or inferred",
  "PatientAddress": "Patient address or location if stated"
}}

Return only the filled JSON. No explanation or markdown formatting.

OCR TEXT:
{ocr_text}
"""


def extract_json_block(text: str) -> Optional[dict]:
    """Extract JSON block from text"""
    match = re.search(r"\{[\s\S]*\}", text)
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None



def normalize_date(value: str) -> str:
    """Convert various date formats to MM/DD/YYYY"""
    if not value:
        return ""

    v = re.sub(r"(\d{1,2})(st|nd|rd|th)", r"\1", value.strip(), flags=re.IGNORECASE)
    formats = ["%m/%d/%Y", "%m-%d-%Y", "%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d"]

    for fmt in formats:
        try:
            dt = datetime.strptime(v, fmt)
            return dt.strftime("%m/%d/%Y")
        except ValueError:
            continue

    return value.strip()


def normalize_name(value: str) -> str:
    """Normalize person name"""
    if not value:
        return ""

    clean = re.sub(r"\b(dr|mr|mrs|ms|miss|prof)\.?\b", "", value, flags=re.IGNORECASE)
    clean = clean.replace(",", " ")
    tokens = [t for t in clean.split() if t]

    if not tokens:
        return ""

    def _cap(tok: str) -> str:
        if len(tok) == 1:
            return tok.upper()
        return tok.capitalize()

    return " ".join(_cap(t) for t in tokens)


def strip_bracketed_text(value: str) -> str:
    """Remove bracketed fragments like '(...)', '[...]', '{...}' from text."""
    if not value:
        return ""

    cleaned = value
    patterns = [r"\([^()]*\)", r"\[[^\[\]]*\]", r"\{[^{}]*\}"]

    # Re-run patterns to handle multiple/simple nested fragments.
    changed = True
    while changed:
        changed = False
        for pattern in patterns:
            next_cleaned = re.sub(pattern, " ", cleaned)
            if next_cleaned != cleaned:
                changed = True
                cleaned = next_cleaned

    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def postprocess(parsed: dict) -> dict:
    """Post-process extracted data (from AIReferral.py)"""
    normalized = {k: str(parsed.get(k, "") or "").strip() for k in EXPECTED_KEYS}

    # Remove bracketed notes from all extracted string values.
    for key in list(normalized.keys()):
        normalized[key] = strip_bracketed_text(normalized[key])

    # Standardize dates
    normalized["ReportDate"] = normalize_date(normalized.get("ReportDate", ""))
    normalized["PatientDOB"] = normalize_date(normalized.get("PatientDOB", ""))

    # Normalize patient name
    pn = normalized.get("PatientName", "")
    if pn:
        pn = pn.strip()
        if pn.isupper():
            pn = pn.title()
        if "," in pn:
            parts = [p.strip() for p in pn.split(",", 1)]
            if len(parts) == 2 and parts[1]:
                pn = f"{parts[1]} {parts[0]}"
        pn = normalize_name(pn)
        normalized["PatientName"] = pn

    # Normalize ReferringMD
    rmd = normalized.get("ReferringMD", "")
    if rmd:
        rmd = rmd.strip()
        rmd = re.sub(r"^(dr\.?|doctor)\s+", "", rmd, flags=re.IGNORECASE)
        rmd = re.sub(r"\b(md|do|np|rn|m\.d\.|d\.o\.)\b\,?\.?$", "", rmd, flags=re.IGNORECASE).strip()
        if "," in rmd:
            parts = [p.strip() for p in rmd.split(",", 1)]
            if len(parts) == 2 and parts[1]:
                rmd = f"{parts[1]} {parts[0]}"
        if rmd:
            if rmd.isupper():
                rmd = rmd.title()
            else:
                rmd = " ".join([w.capitalize() for w in rmd.split()])
            rmd = f"Dr. {rmd}"
        normalized["ReferringMD"] = rmd.strip()

    # Health card
    hc = normalized.get("HealthCardNumber", "")
    if hc:
        hc_clean = re.sub(r"[\s\-]", "", hc)
        if "/" not in hc_clean:
            digits_only = re.sub(r"\D", "", hc_clean)
            if 4 <= len(digits_only) <= 14:
                normalized["HealthCardNumber"] = hc_clean
            else:
                normalized["HealthCardNumber"] = ""

    return normalized


# ============================================================================
# DOCUMENT OPERATIONS
# ============================================================================

def extract_pdf_complete(pdf_path: str, patient_id: int) -> dict:
    """Complete extraction: OCR + AI extraction + normalization"""
    pdf_file = Path(pdf_path)

    if not pdf_file.exists():
        raise FileNotFoundError(f"PDF not found: {pdf_path}")

    print(f"\n[EXTRACT] Processing: {pdf_file.name}")

    try:
        # Step 1: OCR
        print("[1/3] Extracting OCR text...")
        ocr_text = extract_ocr_text(pdf_file)
        print(f"[OK] OCR complete - {len(ocr_text)} characters")

        # Step 2: AI Extraction
        print("[2/3] Extracting fields with AI...")
        prompt = build_prompt(ocr_text)
        response = call_ollama(prompt)

        # Clean response
        cleaned = response.strip()
        cleaned = re.sub(r"^```json\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"^```\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)

        # Step 3: Parse and normalize
        print("[3/3] Normalizing data...")
        parsed = extract_json_block(cleaned)

        if not parsed:
            raise ValueError("Failed to extract JSON from AI response")

        extracted_data = postprocess(parsed)
        print(f"[OK] Extraction complete - {len(extracted_data)} fields")

        # Save to file
        output_name = pdf_file.stem.replace(" ", "_")[:50]
        output_path = OUTPUT_FOLDER / f"{output_name}_extracted.json"
        output_path.write_text(json.dumps(extracted_data, indent=2), encoding="utf-8")
        print(f"[SAVED] {output_path}")

        return extracted_data

    except Exception as e:
        print(f"[ERROR] Extraction failed: {e}")
        raise


def insert_document(pdf_path: str, patient_id: int, extracted_data: dict) -> int:
    """Insert extracted document into tblDocuments"""
    try:
        conn = get_connection()
        cursor = conn.cursor()

        # Prepare data
        document_name = Path(pdf_path).name
        document_type = extracted_data.get("Type", "TBD")
        report_date = extracted_data.get("ReportDate")
        referring_md = extracted_data.get("ReferringMD")
        source_hospital = extracted_data.get("SourceHospitalName")
        source_address = extracted_data.get("SourceHospitalAddress")
        patient_name = extracted_data.get("PatientName")
        patient_dob = extracted_data.get("PatientDOB")
        patient_address = extracted_data.get("PatientAddress")
        gender = extracted_data.get("Gender")
        health_card = extracted_data.get("HealthCardNumber")
        accession_number = extracted_data.get("AccessionNumber")
        patient_md = extracted_data.get("PatientMD")
        priority = extracted_data.get("Priority", "Routine")

        # Convert dates to SQL format
        def parse_date(date_str):
            if not date_str:
                return None
            try:
                return datetime.strptime(date_str, "%m/%d/%Y").date()
            except:
                return None

        report_date_sql = parse_date(report_date)
        patient_dob_sql = parse_date(patient_dob)

        # Insert and get ID
        cursor.execute("""
            INSERT INTO tblDocuments (
                PatientId,
                documentName,
                Document_Type,
                ReportDate,
                ReferringMD,
                SourceHospitalName,
                SourceHospitalAddress,
                PatientName,
                PatientDOB,
                PatientAddress,
                Gender,
                HealthCardNo,
                AccessionNumber,
                PatientMD,
                Priority,
                Pdf_scanned,
                status
            )
            OUTPUT INSERTED.Document_id
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            patient_id,
            document_name,
            document_type,
            report_date_sql,
            referring_md,
            source_hospital,
            source_address,
            patient_name,
            patient_dob_sql,
            patient_address,
            gender,
            health_card,
            accession_number,
            patient_md,
            priority,
            pdf_path,
            "Completed"
        ))

        result = cursor.fetchone()
        document_id = result[0] if result else None
        conn.commit()
        cursor.close()
        conn.close()

        print(f"[DB] Document inserted with ID: {document_id}")
        return document_id

    except Exception as e:
        print(f"[ERROR] Database insertion failed: {e}")
        raise


def update_document_status(document_id: int, status: str, error_msg: Optional[str] = None):
    """Update document status in database"""
    try:
        conn = get_connection()
        cursor = conn.cursor()

        if status == "Completed":
            cursor.execute("""
                UPDATE tblDocuments
                SET status = ?, Finalized_timestamp = GETDATE()
                WHERE Document_id = ?
            """, (status, document_id))
        elif status == "Failed":
            cursor.execute("""
                UPDATE tblDocuments
                SET status = ?, Finalized_timestamp = GETDATE()
                WHERE Document_id = ?
            """, (status, document_id))

        conn.commit()
        cursor.close()
        conn.close()

    except Exception as e:
        print(f"[ERROR] Status update failed: {e}")



if __name__ == "__main__":
    import sys

    if len(sys.argv) >= 3 and sys.argv[1] == "--extract-only":
        pdf_path = sys.argv[2]
        try:
            extracted = extract_pdf_complete(pdf_path, patient_id=0)
            print("JSON_RESULT:" + json.dumps(extracted))
        except Exception as e:
            print(f"\n[FAILED] {e}")
            sys.exit(1)
    else:
        if len(sys.argv) < 3:
            print("Usage: python extraction_service_new.py <pdf_path> <patient_id>")
            print("   or: python extraction_service_new.py --extract-only <pdf_path>")
            sys.exit(1)

        pdf_path = sys.argv[1]
        patient_id = int(sys.argv[2])

        try:
            extracted = extract_pdf_complete(pdf_path, patient_id)
            doc_id = insert_document(pdf_path, patient_id, extracted)
            print(f"\n[SUCCESS] Document {doc_id} created for patient {patient_id}")
        except Exception as e:
            print(f"\n[FAILED] {e}")
            sys.exit(1)
