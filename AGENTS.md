# Project Name

botbop viz is a system for live visualisation of live coded music and a live score on top.
The score is generated out of the live coded data outside this project, this project is just viualising the data.
three distinct groups, the groups here are an initial configuration, a config tab or page makes this adaptable to whatever situatioon occurs, other channels, other instruments, different combinations. the system needds to be flexible
1 DRUMS > midi channels 1-4 are drum data
2 Melody > 10-114 are melodic data. Some expressive CC data is also send (CH10 CC2 and ch11 CC2)
3 midi channels 5-8 are used for visualising a score. Not with musical notes, but in different timebased creative visualisatuons

## Code Style

- Use 2 spaces for indentation
- config files, global and per channel for things like color etc

## Architecture

- use distinct components for each viz laye (midi channel), ensure a global data model allows for sharing of data (eg ch1 data could be driving ch2 colors)
- a specific midi controller  is used for paramters on the vizualisdation, another device for the music (note + CC) data 
- update the ARCHITECTURE.md document on each change, reflecting the current state

## Testing



## Security

- Never commit API keys or secrets
- Validate all user inputs
- Use parameterized queries for database access