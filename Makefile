# Development level: how to build, package and install the extension.
UUID      := tray-my-gnome@augvic
SRC       := tray_my_gnome
BUILD     := build/$(SRC)
DIST      := dist
INSTALL   := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
DOMAIN    := tray-my-gnome
PO_DIR    := $(SRC)/po
POT       := $(PO_DIR)/$(DOMAIN).pot

.PHONY: all build test typecheck pot po pack install uninstall enable disable clean logs

all: build

node_modules:
	npm install

typecheck: node_modules
	npx tsc --noEmit

# A private D-Bus session, so the tests never touch the real tray; St comes from the shell's own libraries.
SHELL_LIBS := /usr/lib/gnome-shell:$(firstword $(wildcard /usr/lib/mutter-*))
test: build
	dbus-run-session -- env GI_TYPELIB_PATH=$(SHELL_LIBS) LD_LIBRARY_PATH=$(SHELL_LIBS) gjs -m tests/run.js

build: node_modules
	rm -rf $(BUILD)
	npx tsc
	cp $(SRC)/metadata.json $(BUILD)/
	cp $(SRC)/stylesheet.css $(BUILD)/
	cp -r $(SRC)/icons $(BUILD)/
	mkdir -p $(BUILD)/schemas
	cp $(SRC)/schemas/*.gschema.xml $(BUILD)/schemas/
	glib-compile-schemas $(BUILD)/schemas
	@for po in $(PO_DIR)/*.po; do \
		lang=$$(basename $$po .po); \
		mkdir -p $(BUILD)/locale/$$lang/LC_MESSAGES; \
		msgfmt --check -o $(BUILD)/locale/$$lang/LC_MESSAGES/$(DOMAIN).mo $$po || exit 1; \
	done

# Extract every _('…') string from the sources into the translation template.
pot:
	xgettext --no-wrap --from-code=UTF-8 --language=JavaScript --keyword=_ --add-comments=Translators: \
		--package-name="Tray My GNOME" --output=$(POT) $$(find $(SRC) -name '*.ts' | sort)

# Bring every translation up to date with the template (new strings appear untranslated).
po: pot
	@for po in $(PO_DIR)/*.po; do msgmerge --update --no-wrap --backup=none --quiet $$po $(POT); done

pack: build
	mkdir -p $(DIST)
	cd $(BUILD) && zip -qr ../../$(DIST)/$(UUID).shell-extension.zip .
	@echo "Package: $(DIST)/$(UUID).shell-extension.zip"

install: build
	rm -rf $(INSTALL)
	mkdir -p $(INSTALL)
	cp -r $(BUILD)/. $(INSTALL)/
	@echo "Installed to $(INSTALL). Log out and back in (Wayland), then run: make enable"

uninstall:
	rm -rf $(INSTALL)

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

logs:
	journalctl -f -o cat /usr/bin/gnome-shell | grep --line-buffered -i 'tray-my-gnome'

clean:
	rm -rf build $(DIST)
