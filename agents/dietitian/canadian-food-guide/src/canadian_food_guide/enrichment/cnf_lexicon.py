from __future__ import annotations

import re
import unicodedata

# Compact "CNF English Description|synonym1,synonym2,..." table resolved at load time.
_PIN_SPEC = """
Vegetable oil, canola|huile,oil,huile vegetale,vegetable oil,huile de canola,canola oil
Vegetable oil, olive|huile d olive,olive oil
Vegetable oil, sesame|huile de sesame,sesame oil
Butter, salted|beurre,butter,beurre sale
Butter, unsalted|beurre non sale,unsalted butter
Salad dressing, mayonnaise, commercial, regular|mayonnaise
Fish, salmon, Atlantic, farmed, raw|saumon,salmon
Fish, cod, Atlantic, raw|morue,cod
Fish, tilapia, raw|tilapia
Fish, trout, rainbow, farmed, raw|truite,trout
Fish, tuna, light, canned in water, drained, unsalted|thon,tuna
Crustaceans, shrimp, mixed species, raw|crevette,shrimp
Chicken, broiler, breast, meat, raw|poitrine de poulet,chicken breast,filet de poulet,chicken tender
Chicken, broiler, thigh, meat, raw|haut de cuisse de poulet,chicken thigh
Chicken, ground, lean, raw|poulet hache,ground chicken
Turkey, ground, raw|dinde hachee,ground turkey
Beef, ground, lean, raw|boeuf hache,ground beef
Pork, ground, lean, raw|porc hache,ground pork
Pork, loin, tenderloin, lean, raw|filet de porc,pork tenderloin
Pork, loin, whole, lean, raw|cotelette de porc,pork chop
Pork, cured, bacon, raw|bacon
Sausage, pork, raw|saucisse
Sausage, chorizo, raw|chorizo
Egg, chicken, whole, fresh or frozen, raw|oeuf,egg
Tofu, regular, firm or extra firm|tofu
Soybeans, green (edamame), frozen, unprepared|edamame
Chickpeas (garbanzo beans, bengal gram), canned, solids and liquid|pois chiche,chickpea
Lentils, mature seeds, cooked, boiled|lentille,lentil
Beans, black, mature seeds, canned, liquid not drained|haricot noir,black bean
Beans, white, mature seeds, canned|haricot blanc,white bean
Hummus, commercial|houmous,hummus
Peanut butter, smooth type, fat, salt and sugar added|beurre d arachide,peanut butter
Peanuts, all types, raw|arachide,peanut
Nuts, walnuts, English, dried|noix de grenoble,walnut
Nuts, almonds, dried|amande,almond
Nuts, cashew nuts, raw|noix de cajou,cashew
Nuts, pine nuts, pignolia, dried|noix de pin,pine nut
Seeds, sesame seeds, whole, dried|graine de sesame,sesame seed
Cheese, parmesan, grated|parmesan,grana padano
Cheese, romano|pecorino
Cheese, mozzarella/pizza mozzarella (25% M.F.)|mozzarella
Cheese, cheddar|cheddar
Cheese, feta|feta
Cheese, ricotta|ricotta
Cheese, cream|fromage a la creme,cream cheese
Cream, sour, cultured, 14% M.F|creme sure,sour cream
Cream, whipping, 35% M.F.|creme
Yogourt (yogurt), Greek style, fat free, 0-0.5% M.F., plain|yogourt grec,greek yogurt
Milk, fluid, partly skimmed, 2% M.F.|lait,milk
Pasta, dry, enriched|pate,pasta,rigatoni,spaghetti,linguine,penne,macaroni,farfalle,orzo,gemelli,cavatappi,conchiglie,mafalda
Pasta, fresh-refrigerated, plain, as purchased|pappardelle
Pasta, Chinese noodles, chow mein|nouille ramen,ramen noodle
Pasta, rice noodles, cooked|nouille udon
Pasta, rice noodles, dry|nouille de riz,rice noodle
Wonton wrapper (egg roll wrapper)|pate a wonton,wonton dough,wonton wrapper
Grains, rice, white, long-grain, regular, dry|riz,rice
Grains, rice, brown, long-grain, dry|riz brun,brown rice
Grains, quinoa, dry|quinoa
Grains, bulgur, dry|boulgour,bulgur
Grains, couscous, dry|couscous
Grains, barley, pearled, dry|orge,barley
Cereal, hot, oats (oatmeal), instant: regular, dry|avoine,oat
Grains, wheat flour, white, all purpose, unbleached|farine,flour
Bread, crumbs, dry, grated, plain|panko,chapelure
Tortilla, ready-to-bake or -fry, flour|tortilla
Bread, pita, white, enriched|pita
Spinach, raw|epinard,spinach
Broccoli, raw|brocoli,broccoli
Cauliflower, raw|chou-fleur,chou fleur,cauliflower
Bok choy, pak-choi, raw|bok choy
Kale, raw|kale,chou frise
Cabbage, raw|chou,cabbage
Carrot, raw|carotte,carrot,mirepoix
Sweet potato, raw|patate douce,sweet potato
Potato, flesh and skin, raw|pomme de terre,potato
Squash, summer, zucchini, includes skin, raw|zucchini,courgette
Squash, winter, butternut, raw|courge,squash
Pepper, sweet, red, raw|poivron,bell pepper
Tomato, sun-dried|tomate sechee,sun-dried tomato,sun dried tomato
Tomato, canned, crushed|tomate broyee,crushed tomato
Tomato, canned, paste|pate de tomate,tomato paste
Tomato, red, ripe, raw, year round average|tomate,tomato
Cucumber, raw|concombre,cucumber
Onion, green (scallion), raw, tops and bulb|oignon vert,green onion,scallion
Onion, raw|oignon,onion
Shallot, raw|echalote,shallot
Garlic, raw|ail,garlic
Ginger root, raw|gingembre,ginger
Mushroom, white, raw|champignon,mushroom
Avocado, raw, all commercial varieties|avocat,avocado
Beans, snap, green, raw|haricot vert,green bean
Corn, sweet, yellow, raw|mais,corn
Lettuce, cos or romaine, raw|laitue,lettuce,salade
Arugula, raw|roquette,arugula
Lemon, raw, without peel|citron,lemon
Lime, raw|lime
Coriander (cilantro), raw|coriandre,cilantro
Sweets, honey, strained or extracted|miel,honey
Sweets, syrup, maple, bulk|sirop d erable,maple syrup
Sweets, sugars, granulated|sucre,sugar
Sweets, sugars, brown|cassonade,brown sugar
Soy sauce (made with soy and wheat), shoyu, regular|sauce soya,soy sauce
Soy sauce (made from soy), tamari|sauce tamari
Soybean, fermented products, miso|miso,pate de miso
Sauce, hoisin, ready-to-serve|sauce hoisin,hoisin sauce
Sauce, mustard, brown, ready-to-serve|moutarde,mustard
Vinegar, cider|vinaigre,vinegar
Soup, bouillon, cubes and granules, dry|demi-glace,broth concentrate,bouillon
"""  # noqa: E501

PIN_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = tuple(
    (line.split("|", 1)[0], tuple(line.split("|", 1)[1].split(",")))
    for line in _PIN_SPEC.strip().splitlines()
)
TAXONOMY_PREFIXES = frozenset({
    "fish", "poisson", "crustaceans", "crustaces", "mollusks", "mollusques", "nuts", "noix",
    "seeds", "graines", "sweets", "sucreries", "spices", "epices", "grains", "cereals",
    "cereales", "sauce", "soup", "soupe", "beans", "haricots",
})
SKIP_TO_TASTE = frozenset({
    "sel et poivre", "salt and pepper", "poivre et sel", "sel", "salt",
    "poivre", "pepper", "eau", "water", "glace", "ice",
})
VOLUME_TO_ML: dict[str, float] = {
    "ml": 1.0, "l": 1000.0, "tsp": 5.0, "teaspoon": 5.0, "teaspoons": 5.0, "c a the": 5.0,
    "tbsp": 15.0, "tbs": 15.0, "tablespoon": 15.0, "tablespoons": 15.0, "c a soupe": 15.0,
    "cup": 250.0, "cups": 250.0, "tasse": 250.0, "tasses": 250.0,
}
MASS_TO_G = {"g": 1.0, "gram": 1.0, "grams": 1.0, "kg": 1000.0, "oz": 28.35, "lb": 453.6}
NAMED_UNITS = {
    "gousse": 4.0, "clove": 4.0, "cloves": 4.0, "pincee": 0.5, "pinch": 0.5,
    "tranche": 28.0, "tranches": 28.0, "slice": 28.0, "slices": 28.0, "botte": 25.0,
    "bouquet": 25.0, "bunch": 25.0, "branche": 25.0, "pack": 15.0, "paquet": 15.0,
    "sachet": 15.0, "boite": 300.0, "can": 300.0, "conserve": 300.0, "contenant": 300.0,
}
COUNT_WEIGHT_HINTS: tuple[tuple[tuple[str, ...], float], ...] = (
    (("sun-dried tomato", "sun dried tomato", "tomate sechee"), 4.0), (("wonton",), 8.0),
    (("gousse", "clove", "ail", "garlic"), 4.0), (("oignon vert", "green onion", "scallion"), 15.0),
    (("broth concentrate", "demi-glace", "cube", "pack", "sachet"), 12.0),
    (("echalote", "shallot"), 40.0), (("tortilla", "pita"), 45.0), (("oeuf", "egg"), 50.0),
    (("lime", "citron", "lemon"), 60.0),
    (("poitrine de poulet", "chicken breast", "haut de cuisse", "chicken thigh",
      "salmon", "saumon", "morue", "cod", "tilapia", "truite", "trout"), 150.0),
    (("oignon", "onion", "carotte", "carrot", "pomme de terre", "potato",
      "poivron", "bell pepper", "tomate", "tomato"), 120.0),
    (("zucchini", "courgette", "concombre", "cucumber", "patate douce", "sweet potato"), 180.0),
)
PASTE_GUARDS = (" curry ", " cari ", " miso ", " gochujang ", " harissa ", " tikka ")
UNITLESS_SMALL = ("wonton", "crevette", "shrimp", "tomate cerise", "cherry tomato")
STOP_WORDS = frozenset({
    "fresh", "frais", "fraiche", "baby", "bebe", "organic", "chopped", "hache",
    "shredded", "rape", "avec", "with", "and", "pour", "for",
})
OIL_KW = frozenset({"oil", "huile", "butter", "beurre", "mayonnaise", "margarine", "lard"})
MEAT_KW = frozenset({
    "sausage", "saucisse", "bacon", "ham", "jambon", "pork", "porc", "beef", "boeuf", "chicken",
    "poulet", "duck", "canard", "lamb", "agneau", "veal", "veau", "turkey", "dinde", "prosciutto",
    "pancetta", "chorizo", "pepperoni", "salami",
})


def norm_text(s: str | None) -> str:
    if not s:
        return ""
    s = s.lower().replace("œ", "oe").replace("æ", "ae").replace("’", "'")
    s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s-]", " ", s)).strip()


def singular_token(t: str) -> str:
    if len(t) <= 3:
        return t
    if t.endswith("ies") and len(t) > 4:
        return t[:-3] + "y"
    if t.endswith("aux") and len(t) > 4:
        return t[:-3] + "al"
    if t.endswith("s") and not t.endswith(("us", "is", "as", "os", "ss", "pois")):
        return t[:-1]
    return t
