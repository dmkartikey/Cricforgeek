"""The name printed for a player is the common name. Nicknames stay searchable and nothing else."""
from cricforgeek.fullnames import display_name, photo_query_name, remember_names, search_aliases


def test_label_leads_even_when_a_nickname_is_seen_first():
    lst = []
    remember_names(lst, "", "Thala")
    remember_names(lst, "MS Dhoni", "Mahendra Singh Dhoni")
    remember_names(lst, "MS Dhoni", "Captain Cool")
    assert lst[0] == "MS Dhoni"
    assert "Thala" in lst and "Mahendra Singh Dhoni" in lst


def test_qid_is_dropped_but_a_name_starting_with_q_is_kept():
    lst = []
    remember_names(lst, "Quinton de Kock", "Q470774")
    assert lst == ["Quinton de Kock"]
    assert display_name("Q de Kock", lst) == "Quinton de Kock"


def test_published_rows_print_the_common_name_not_the_nickname():
    # search.json as it is on the site today: the scorecard name was stripped, so a nickname leads
    assert display_name("MS Dhoni", ["Thala", "MSD", "Mahendra Singh Dhoni", "Captain Cool", "D. Dhenier"]) == "Mahendra Singh Dhoni"
    assert display_name("Rashid Khan", ["Old Child", "Rashid Khan Arman"]) == ""
    assert display_name("Shahid Afridi", ["Lala", "Boom Boom", "Khan", "Afridi", "Sahibzada Mohammad Shahid Khan Afridi"]) == ""
    assert display_name("Harbhajan Singh", ["Bhajji", "Harbhajan Singh Plaha"]) == ""
    assert display_name("Shoaib Akhtar", ["Rawalpindi Express"]) == ""
    assert display_name("Yuvraj Singh", ["Prince", "Bowlers' Nightmare", "Prince of Indian Cricket"]) == ""
    assert display_name("V Kohli", ["Virat Kohli"]) == "Virat Kohli"
    assert display_name("RG Sharma", ["Rohit Sharma", "Hitman", "Rohit Gurunath Sharma"]) == "Rohit Sharma"
    assert display_name("AB de Villiers", ["Abraham Benjamin de Villiers"]) == "Abraham Benjamin de Villiers"
    assert display_name("AC Jayangani", ["Chamari Atapattu", "Atapattu Mudiyanselage Chamari Jayangani"]) == "Chamari Atapattu"
    assert display_name("PWH de Silva", ["Wanindu Hasaranga", "Pinnaduwage Wanindu Hasaranga de Silva"]) == "Wanindu Hasaranga"
    assert display_name("RA Jadeja", ["Ravindra Jadeja", "Sir Ravindra Jadeja"]) == "Ravindra Jadeja"
    assert display_name("CH Gayle", ["Chris Gayle", "Christopher Henry Gayle"]) == "Chris Gayle"
    # a shared word is not enough: this must not become "Mehidy Hasan" and drop Miraz
    assert display_name("Mehedi Hasan Miraz", ["Mehedi Hasan", "Mehidy Hasan", "Mehidy Hasan Miraz"]) == ""
    assert display_name("Babar Azam", ["Mohammad Babar Azam"]) == "Mohammad Babar Azam"
    assert display_name("Naseem Shah", ["Naseem Shah (cricketer)", "Nasim Shah"]) == ""


def test_fresh_wikidata_list_prefers_the_label_and_writes_initials_out():
    assert display_name("MS Dhoni", ["MS Dhoni", "Thala", "MSD", "Mahendra Singh Dhoni", "Captain Cool"]) == "Mahendra Singh Dhoni"
    assert display_name("Rashid Khan", ["Rashid Khan", "Old Child", "Rashid Khan Arman"]) == ""
    assert display_name("AB de Villiers", ["AB de Villiers", "Abraham Benjamin de Villiers"]) == "Abraham Benjamin de Villiers"
    assert display_name("V Kohli", ["Virat Kohli"]) == "Virat Kohli"


def test_search_field_leads_with_the_printed_name_and_keeps_nicknames():
    dhoni = search_aliases("MS Dhoni", ["MS Dhoni", "Mr. Cool", "Mahi", "Dhoni", "Thala", "MSD", "Mahendra Singh Dhoni", "Captain Cool"]).split("|")
    assert dhoni[0] == "Mahendra Singh Dhoni"
    assert "Thala" in dhoni and "MSD" in dhoni
    assert "MS Dhoni" not in dhoni  # duplicates the scorecard; the slot stays free for a nickname
    assert len(dhoni) <= 6

    rashid = search_aliases("Rashid Khan", ["Rashid Khan", "Old Child", "Rashid Khan Arman"]).split("|")
    assert rashid[0] == "Rashid Khan"
    assert "Old Child" in rashid

    afridi = search_aliases("Shahid Afridi", ["Shahid Afridi", "Lala", "Boom Boom"]).split("|")
    assert afridi[0] == "Shahid Afridi"
    assert "Lala" in afridi


def test_photo_search_does_not_use_a_nickname():
    assert photo_query_name("MS Dhoni", ["MS Dhoni", "Mr. Cool", "Mahendra Singh Dhoni"]) == "Mahendra Singh Dhoni"
    assert photo_query_name("Rashid Khan", ["Rashid Khan", "Old Child"]) == "Rashid Khan"
    assert photo_query_name("Shoaib Akhtar", ["Rawalpindi Express"]) == ""
