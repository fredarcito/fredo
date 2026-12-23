#pragma once
#include "ui.hpp"

int testPetPlacement(fredo::Ui &ui);
int runPet(fredo::Ui &ui, const fredo::Ui::Pixel *rgb, bool (*render)(uint32_t));
