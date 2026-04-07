#!/usr/bin/env python3
"""
Simple JSON extraction checker.
Looks for a JSON file in extraction_data/ folder matching the PDF filename.
"""

import sys
import json
import os
from pathlib import Path

def check_and_extract(pdf_path):
    """Check for matching JSON file and return its content."""
    
    # Get the PDF filename without extension
    pdf_name = Path(pdf_path).stem
    
    # Strip timestamp prefix (format: TIMESTAMP_filename)
    # If filename starts with digits followed by underscore, remove that part
    if '_' in pdf_name:
        parts = pdf_name.split('_', 1)
        if parts[0].isdigit():  # timestamp is all digits
            pdf_name = parts[1]
    
    # Look for JSON file in extraction_data folder
    extraction_data_dir = Path(__file__).parent / 'extraction_data'
    json_file = extraction_data_dir / f'{pdf_name}.json'
    
    if json_file.exists():
        try:
            with open(json_file, 'r', encoding='utf-8') as f:
                data = json.load(f)
            # Output in format that server.js can parse
            print(f"JSON_RESULT:{json.dumps(data)}")
            return True
        except Exception as e:
            print(f"Error reading {json_file}: {str(e)}", file=sys.stderr)
            return False
    else:
        print(f"No JSON file found: {json_file}", file=sys.stderr)
        return False

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print("Usage: check_json_extraction.py <pdf_path>", file=sys.stderr)
        sys.exit(1)
    
    pdf_path = sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == '--extract-only' else sys.argv[1]
    
    if check_and_extract(pdf_path):
        sys.exit(0)
    else:
        sys.exit(1)
