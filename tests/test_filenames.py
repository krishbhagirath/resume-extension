import pytest

import pipeline

BANK = {"profile": {"first_name": "Jordan", "last_name": "Avery"}, "settings": {}}


@pytest.mark.parametrize("company,role,expected", [
    ("Shopify", "Software Engineering Intern (Backend)", "Jordan_Avery_Shopify_SoftwareEngineeringIntern_Resume.pdf"),
    ("Jane Street Capital, LLC", "Software Engineer Intern - Summer 2026", "Jordan_Avery_JaneStreetCapital_SoftwareEngineerIntern_Resume.pdf"),
    ("Café Inc.", "AI/ML Intern", "Jordan_Avery_Cafe_AIMLIntern_Resume.pdf"),
    ("AT&T", "C++ Developer", "Jordan_Avery_ATAndT_CppDeveloper_Resume.pdf"),
    ("", "", "Jordan_Avery_Company_Resume.pdf"),
    ("../../etc", "<script>", "Jordan_Avery_Etc_Script_Resume.pdf"),
])
def test_filenames(company, role, expected):
    assert pipeline.pdf_filename(BANK, company, role) == expected


def test_filename_pattern_setting():
    b = {**BANK, "settings": {"filename_pattern": "{first}_{last}_Resume_{company}"}}
    assert pipeline.pdf_filename(b, "Acme", "Dev") == "Jordan_Avery_Resume_Acme.pdf"
